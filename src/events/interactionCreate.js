'use strict';

const { User, GuildMember } = require('discord.js');
const { panel, EMOJI } = require('../utils/ui');
const views = require('../modules/network/views');
const brand = require('../utils/brand');
const { parseColor, isUrl } = require('../utils/validate');
const { extractCodes, lookupInvite } = require('../modules/network/invites');

function createInteractionHandler(services) {
  const { config, guildConfig, permissions, automod, network, tickets, snipeCommands, walletCommands, afk, brandStore, guides, premium, cards, tools, giveaways, games } = services;

  const reply = (i, title, body) => i.reply(panel(title, body.slice(0, 3800), { ephemeral: true }));
  const deny = (i, body) => i.reply(panel('Not allowed', body, { emoji: EMOJI.warning, ephemeral: true }));
  const ownerOnly = (i) => permissions.isAdmin(i.guild, i.user.id);
  const usableRole = (i, role) => !role || (role.id !== i.guild.id && !role.managed);

  const handlers = {
    async prefix(i) {
      if (i.options.getSubcommand() === 'view') return reply(i, 'Prefix', `Current prefix: \`${guildConfig.get(i.guildId).prefix}\``);
      if (!ownerOnly(i)) return deny(i, 'Only the owner or developer can change the prefix.');
      const value = i.options.getString('value', true);
      try {
        guildConfig.setPrefix(i.guildId, value, i.user.id);
      } catch (error) {
        if (error instanceof RangeError) return deny(i, error.message);
        throw error;
      }
      return reply(i, 'Prefix updated', `New prefix: \`${value}\``);
    },

    async staffrole(i) {
      if (!ownerOnly(i)) return deny(i, 'Only the owner or developer can set the staff role.');
      const role = i.options.getRole('role', true);
      if (!usableRole(i, role)) return deny(i, 'Choose a normal role, not @everyone or a bot role.');
      guildConfig.setStaffRole(i.guildId, role.id, i.user.id);
      return reply(i, 'Staff role updated', `Staff role: <@&${role.id}>`);
    },

    async settings(i) {
      if (!ownerOnly(i)) return deny(i, 'Only the owner or developer can use settings.');
      const action = i.options.getSubcommand();
      if (action === 'censor') guildConfig.set(i.guildId, 'censorSnipes', i.options.getBoolean('enabled', true), i.user.id);
      if (action === 'logchannel') guildConfig.set(i.guildId, 'logChannelId', i.options.getChannel('channel', true).id, i.user.id);
      if (action === 'ticketcategory') guildConfig.set(i.guildId, 'ticketCategoryId', i.options.getChannel('category', true).id, i.user.id);
      if (action === 'verifiedrole') {
        const role = i.options.getRole('role', true);
        if (!usableRole(i, role)) return deny(i, 'Choose a normal role.');
        guildConfig.set(i.guildId, 'verifiedRoleId', role.id, i.user.id);
      }
      const s = guildConfig.get(i.guildId);
      return reply(i, 'Settings', [
        `Prefix: \`${s.prefix}\``,
        `Staff role: ${s.staffRoleId ? `<@&${s.staffRoleId}>` : 'not set'}`,
        `Verified role: ${s.verifiedRoleId ? `<@&${s.verifiedRoleId}>` : 'not set'}`,
        `Censor snipes: ${s.censorSnipes ? 'on' : 'off'}`,
        `Alert channel: ${s.logChannelId ? `<#${s.logChannelId}>` : 'not set'}`,
        `Ticket category: ${s.ticketCategoryId ? `<#${s.ticketCategoryId}>` : 'not set'}`,
      ].join('\n'));
    },

    async automod(i) {
      if (!permissions.isAdmin(i.guild, i.user.id)) return deny(i, 'Only the owner or developer can configure automod.');
      const action = i.options.getSubcommand();
      if (action === 'add' || action === 'remove') {
        const input = i.options.getString('words', true);
        const n = action === 'add' ? automod.addWords(i.guildId, input) : automod.removeWords(i.guildId, input);
        network.audit(i.guildId, i.user.id, `automod.${action}`, { count: n });
        return reply(i, 'Automod', `${action === 'add' ? 'Added' : 'Removed'} ${n} word(s).`);
      }
      if (action === 'list') {
        const words = automod.words(i.guildId).map((w) => `||${views.safe(w)}||`).join(', ') || 'None';
        const bypass = automod.bypasses(i.guildId).map((b) => (b.kind === 'user' ? `<@${b.target_id}>` : `<@&${b.target_id}>`)).join(', ') || 'None';
        return reply(i, 'Automod', `**Blacklist**\n${words.slice(0, 2800)}\n**Bypassed**\n${bypass.slice(0, 800)}`);
      }
      const target = i.options.getMentionable('target', true);
      const isUser = target instanceof User || target instanceof GuildMember;
      const kind = isUser ? 'user' : 'role';
      const n = action === 'bypass' ? automod.addBypass(i.guildId, kind, target.id) : automod.removeBypass(i.guildId, kind, target.id);
      network.audit(i.guildId, i.user.id, `automod.${action}`, { kind, id: target.id });
      return reply(i, 'Automod', n ? 'Bypass updated.' : 'Nothing changed.');
    },

    async thresholds(i) {
      if (!ownerOnly(i)) return deny(i, 'Only the owner or developer can manage milestones.');
      const action = i.options.getSubcommand();
      const members = i.options.getInteger('members');
      const role = i.options.getRole('role');
      if (!usableRole(i, role)) return deny(i, 'Choose a normal role.');
      let ok = true;
      if (action === 'add') ok = network.addThreshold(i.guildId, members, role?.id ?? null, i.user.id);
      if (action === 'change') ok = network.changeThreshold(i.guildId, members, { newMembers: i.options.getInteger('new_members'), roleId: role?.id }, i.user.id);
      if (action === 'remove') ok = network.removeThreshold(i.guildId, members, i.user.id);
      if (!ok) return deny(i, 'Nothing changed. Check the member count (no duplicates, 25 at most).');
      const lines = network.thresholds(i.guildId).map((t) => `${views.num(t.members)} → ${t.role_id ? `<@&${t.role_id}>` : 'no role'}`);
      return reply(i, 'Milestones', lines.join('\n') || 'None');
    },

    async network(i) {
      if (!permissions.isAdmin(i.guild, i.user.id)) return deny(i, 'Only the owner or developer can do that.');
      const enabled = i.options.getSubcommand() === 'enable';
      guildConfig.set(i.guildId, 'networkEnabled', enabled, i.user.id);
      return reply(i, 'Network', enabled
        ? 'Network tickets are **enabled** again.'
        : 'Network tickets are **frozen**. All data is kept, and `/user servers` and `/userservers` still work. Use `/network enable` to bring tickets back.');
    },

    async ticketpanel(i) {
      if (!ownerOnly(i)) return deny(i, 'Only the owner or developer can post the panel.');
      await i.channel.send(views.ticketPanel(views.brandOf(i.guild)));
      return reply(i, 'Network', 'Panel posted.');
    },

    async userservers(i) {
      if (!permissions.isStaff(i.guild, i.member)) return deny(i, 'Only staff can manage networks.');
      return i.options.getSubcommand() === 'add' ? addServer(i) : removeServer(i);
    },

    guide: (i) => guides.command(i),
    premium: (i) => premium.command(i),
    gw: (i) => giveaways.command(i),
    drop: (i) => giveaways.command(i),
    title: (i) => cards.title(i),
    scam: (i) => cards.scam(i),

    async brand(i) {
      if (!permissions.isAdmin(i.guild, i.user.id)) return deny(i, 'Only the owner or developer can change the look.');
      if (i.options.getSubcommand() === 'reset') {
        brandStore.reset(i.guildId);
        return reply(i, 'Brand', 'Back to the default look.');
      }
      const changes = {};
      const colour = i.options.getString('color');
      if (colour !== null) {
        changes.color = parseColor(colour);
        if (changes.color === null) return deny(i, 'Use a hex colour like #5865F2.');
      }
      const style = i.options.getString('line');
      if (style !== null) changes.line = style;
      const link = i.options.getString('link');
      if (link !== null) {
        const full = /^https?:\/\//i.test(link) ? link : `https://${link}`;
        if (!isUrl(full)) return deny(i, 'That is not a link.');
        changes.link = full;
      }
      const file = i.options.getAttachment('thumbnail');
      await i.deferReply({ flags: 64 });
      const done = (title, body) => i.editReply({ ...panel(title, body), flags: 32768 });
      if (file) {
        const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }[file.contentType];
        if (!ext || file.size > 1_000_000) return done('Brand', 'Use a PNG, JPG, GIF or WEBP under 1 MB.');
        const response = await fetch(file.url, { signal: AbortSignal.timeout(8000) });
        if (!response.ok) return done('Brand', 'I could not download that image. Try again.');
        changes.thumbnail = Buffer.from(await response.arrayBuffer());
        changes.thumbnail_ext = ext;
      }
      if (!Object.keys(changes).length) return done('Brand', 'Give a color, thumbnail, link or line to change.');
      brandStore.set(i.guildId, changes);
      network.audit(i.guildId, i.user.id, 'brand.set', { keys: Object.keys(changes) });
      return done('Brand updated', 'This is how every embed looks now.');
    },

  };

  async function addServer(i) {
      const user = i.options.getUser('user', true);
      if (user.bot) return deny(i, 'Choose a person, not a bot.');
      const [code] = extractCodes(i.options.getString('invite', true));
      if (!code) return deny(i, 'That is not a Discord invite link.');
      await i.deferReply({ flags: 64 });
      const say = (body) => i.editReply(panel('Network', body));
      const found = await lookupInvite(i.client, code);
      if (!found.ok) return say(found.reason === 'invalid' ? 'That invite is invalid or expired.' : 'Discord could not be reached. Try again.');
      const override = i.options.getInteger('members');
      const memberCount = override ?? found.memberCount;
      if (memberCount === null) return say('Discord gave no member count. Run it again with the members option.');
      const added = network.addServer(i.guildId, user.id, {
        serverId: found.serverId, name: found.name, inviteCode: code, memberCount, override: override !== null,
      }, i.user.id);
      return say(added ? `Added ${views.safe(found.name)}. New total: ${views.num(network.total(i.guildId, user.id))}` : 'That server is already verified for this user.');
  }

  async function removeServer(i) {
      const user = i.options.getUser('user', true);
      const done = network.removeServer(i.guildId, user.id, i.options.getString('server', true), i.user.id);
      return reply(i, 'Network', done ? `Removed. New total: ${views.num(network.total(i.guildId, user.id))}` : 'That server is not in their network.');
  }

  function profileOf(target, page) {
    return views.profile(
      target.id, target.displayName ?? target.username, target.displayAvatarURL({ extension: 'png', size: 256 }),
      network.ownerServers(config.guildId, target.id), network.total(config.guildId, target.id), page,
    );
  }

  async function autocomplete(i) {
    if (i.commandName === 'guide') return guides.autocomplete(i);
    if (i.commandName === 'title') return cards.autocomplete(i);
    if (i.commandName === 'gw') return giveaways.autocomplete(i);
    if (i.commandName !== 'userservers' || !permissions.isStaff(i.guild, i.member)) return i.respond([]);
    const userId = i.options.get('user')?.value;
    const typed = i.options.getFocused().toLowerCase();
    const list = userId ? network.ownerServers(i.guildId, userId) : [];
    return i.respond(list.filter((s) => s.name.toLowerCase().includes(typed)).slice(0, 25)
      .map((s) => ({ name: s.name.slice(0, 100), value: s.server_id })));
  }

  // Freezing only pauses tickets; lookups and staff management keep working.
  const NETWORK_COMMANDS = new Set(['ticketpanel']);
  const TOOLS = new Set(['calc', 'avatar', 'banner', 'userinfo', 'timestamp', 'ping']);
  const PERSONAL = new Set(['setaddy', 'mybal', 'bal', 'addy', 'afk', 'user', ...TOOLS]);

  /** Wallet, AFK, network lookup and tools work anywhere; everything else only in the home server. */
  function isPersonal(i) {
    if (i.isChatInputCommand() || i.isAutocomplete()) return PERSONAL.has(i.commandName);
    return ['w', 'afk', 'user'].includes(i.customId?.split(':')[0]);
  }

  const frozen = (i) => i.reply(panel('Network', 'Network tickets are paused for now.', { ephemeral: true }));

  async function route(i) {
    if (isPersonal(i)) {
      if (i.isAutocomplete()) return walletCommands.autocomplete(i);
      if (i.isChatInputCommand()) {
        if (TOOLS.has(i.commandName)) return tools[i.commandName](i);
        if (i.commandName === 'user') return i.reply(profileOf(i.options.getUser('user') ?? i.user, 0));
        return i.commandName === 'afk' ? afk.slash(i) : walletCommands[i.commandName](i);
      }
      const [scope, ...parts] = i.customId.split(':');
      if (scope === 'user') {
        const target = await i.client.users.fetch(parts[0]);
        return i.update({ ...profileOf(target, Number(parts[1])), flags: 32768 });
      }
      return scope === 'afk' ? afk.button(i, parts) : walletCommands.component(i, parts);
    }
    const networkOn = guildConfig.get(i.guildId).networkEnabled;
    if (i.isAutocomplete()) return autocomplete(i);
    if (i.isChatInputCommand()) {
      if (!networkOn && NETWORK_COMMANDS.has(i.commandName)) return frozen(i);
      return handlers[i.commandName]?.(i);
    }
    if (i.isButton() || i.isStringSelectMenu()) {
      const [scope, ...parts] = i.customId.split(':');
      // Closing stays available so open tickets can be cleared while frozen.
      const closing = ['close', 'confirmclose'].includes(parts[0]);
      if (!networkOn && scope === 'net' && !closing) return frozen(i);
      if (scope === 'snipe') return snipeCommands.button(i, parts);
      if (scope === 'net') return tickets.component(i, parts);
      if (scope === 'gw') return giveaways.component(i, parts);
      if (scope === 'tt' || scope === 'ch') return games.component(i, parts);
      if (scope === 'ck') return cards.button(i, parts);
      if (scope === 'g') return ['buy', 'close', 'confirmclose'].includes(parts[0]) ? premium.component(i, parts) : guides.component(i, parts);
    }
    if (i.isModalSubmit?.() && i.customId.startsWith('sm:')) return cards.submit(i, i.customId.split(':').slice(1));
    if (i.isModalSubmit?.() && i.customId.startsWith('gm:')) return guides.submit(i, i.customId.split(':').slice(1));
    return undefined;
  }

  return async function onInteraction(i) {
    if (i.guildId !== config.guildId && !isPersonal(i)) return;
    try {
      await route(i);
    } catch (error) {
      console.error('Interaction failed:', error);
      if (!i.isAutocomplete()) {
        const message = panel('Error', 'Something went wrong. Please try again.', { emoji: EMOJI.warning, ephemeral: true });
        await (i.deferred || i.replied ? i.followUp(message) : i.reply(message)).catch(() => {});
      }
    }
  };
}

module.exports = { createInteractionHandler };
