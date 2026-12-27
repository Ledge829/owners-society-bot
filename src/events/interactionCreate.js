'use strict';

const { User, GuildMember } = require('discord.js');
const { panel, EMOJI } = require('../utils/ui');
const views = require('../modules/network/views');
const { extractCodes, lookupInvite } = require('../modules/network/invites');

function createInteractionHandler(services) {
  const { config, guildConfig, permissions, automod, network, tickets, snipeCommands, walletCommands, afk } = services;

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
        ? 'Network verification is **enabled** again.'
        : 'Network verification is **frozen**. All data is kept. Use `/network enable` to bring it back.');
    },

    async ticketpanel(i) {
      if (!ownerOnly(i)) return deny(i, 'Only the owner or developer can post the panel.');
      await i.channel.send(views.ticketPanel(views.brandOf(i.guild)));
      return reply(i, 'Network', 'Panel posted.');
    },

    async user(i) {
      const target = i.options.getUser('user') ?? i.user;
      return i.reply(profileOf(i, target, 0));
    },

    async useradd(i) {
      if (!permissions.isStaff(i.guild, i.member)) return deny(i, 'Only staff can manage networks.');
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
    },

    async userremove(i) {
      if (!permissions.isStaff(i.guild, i.member)) return deny(i, 'Only staff can manage networks.');
      const user = i.options.getUser('user', true);
      const done = network.removeServer(i.guildId, user.id, i.options.getString('server', true), i.user.id);
      return reply(i, 'Network', done ? `Removed. New total: ${views.num(network.total(i.guildId, user.id))}` : 'That server is not in their network.');
    },
  };

  function profileOf(i, target, page) {
    return views.profile(
      target.id, target.displayAvatarURL({ extension: 'png', size: 256 }),
      network.ownerServers(i.guildId, target.id), network.total(i.guildId, target.id),
      network.thresholds(i.guildId), page, views.brandOf(i.guild),
    );
  }

  async function autocomplete(i) {
    if (i.commandName !== 'userremove' || !permissions.isStaff(i.guild, i.member)) return i.respond([]);
    const userId = i.options.get('user')?.value;
    const typed = i.options.getFocused().toLowerCase();
    const list = userId ? network.ownerServers(i.guildId, userId) : [];
    return i.respond(list.filter((s) => s.name.toLowerCase().includes(typed)).slice(0, 25)
      .map((s) => ({ name: s.name.slice(0, 100), value: s.server_id })));
  }

  const NETWORK_COMMANDS = new Set(['ticketpanel', 'useradd', 'userremove', 'user']);
  const PERSONAL = new Set(['setaddy', 'mybal', 'addy', 'afk']);

  /** Wallet and AFK work anywhere; everything else only in the home server. */
  function isPersonal(i) {
    if (i.isChatInputCommand() || i.isAutocomplete()) return PERSONAL.has(i.commandName);
    return ['w', 'afk'].includes(i.customId?.split(':')[0]);
  }

  const frozen = (i) => i.reply(panel('Network', 'Network verification is paused for now.', { ephemeral: true }));

  async function route(i) {
    if (isPersonal(i)) {
      if (i.isAutocomplete()) return walletCommands.autocomplete(i);
      if (i.isChatInputCommand()) return i.commandName === 'afk' ? afk.slash(i) : walletCommands[i.commandName](i);
      const [scope, ...parts] = i.customId.split(':');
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
      if (!networkOn && (scope === 'user' || (scope === 'net' && !closing))) return frozen(i);
      if (scope === 'snipe') return snipeCommands.button(i, parts);
      if (scope === 'net') return tickets.component(i, parts);
      if (scope === 'user') {
        const target = await i.client.users.fetch(parts[0]);
        return i.update(profileOf(i, target, Number(parts[1])));
      }
    }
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
