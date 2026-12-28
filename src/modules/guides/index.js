'use strict';

const {
  StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ButtonStyle, MessageFlags,
} = require('discord.js');
const views = require('../network/views');
const { EMOJI } = require('../../utils/ui');

const PLANET = '<:Planet:1482370932377911516>';
const STARTERS = ['Growing Network?', 'Building Repute'];
const MAX_GUIDES = 25; // one dropdown
const MAX_CONTENT = 20_000;
const MAX_INTRO = 3500;
const PAGE = 3500;

const INTRO = [
  'Running a server is more than making channels and waiting for people to show up. These guides are written for **server owners** who want to grow with a plan instead of guessing.',
  '**What are they?**\nShort, focused write-ups from Owners Society. Each one covers a single topic, so you can go straight to the thing you are stuck on and skip the rest.',
  '**Free and premium**\nGuides come in a **free** version that anyone can read. Some also have a **premium** version that goes further, for members with premium access.',
  '**How to read them**\nPress **Browse Guides**, then pick a guide from the dropdown. It opens privately, so only you can see it. New guides show up in the same list as they are added.',
].join('\n\n');

/** Splits long text on line breaks so each page fits in one message. */
function pages(text) {
  const out = [];
  let rest = text;
  while (rest.length > PAGE) {
    let cut = rest.lastIndexOf('\n', PAGE);
    if (cut < PAGE / 2) cut = rest.lastIndexOf(' ', PAGE);
    if (cut < PAGE / 2) cut = PAGE;
    out.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  out.push(rest);
  return out;
}

/** Select menu emoji. A custom emoji the bot cannot use would make Discord reject the whole menu. */
function optionEmoji(value, client) {
  const custom = /^<(a?):(\w+):(\d+)>$/.exec(value);
  if (!custom) return { name: value };
  return client?.emojis?.cache.has(custom[3]) ? { id: custom[3], name: custom[2], animated: Boolean(custom[1]) } : null;
}

const isEmoji = (value) => /^<a?:\w{2,32}:\d{15,22}>$/.test(value) || /^\p{Extended_Pictographic}[\p{Emoji_Modifier}\u200d\ufe0f\p{Extended_Pictographic}]{0,10}$/u.test(value);

function createGuides({ db, permissions }) {
  const settingsRow = db.prepare('SELECT * FROM guide_settings WHERE guild_id = ?');
  const allRows = db.prepare('SELECT * FROM guides WHERE guild_id = ? ORDER BY id');
  const oneRow = db.prepare('SELECT * FROM guides WHERE guild_id = ? AND id = ?');
  const addRow = db.prepare('INSERT OR IGNORE INTO guides (guild_id, name, emoji) VALUES (?, ?, ?)');

  /** The two starter guides are created once, so removing them sticks. */
  function settings(guildId) {
    const found = settingsRow.get(guildId);
    if (found) return found;
    db.prepare('INSERT INTO guide_settings (guild_id) VALUES (?)').run(guildId);
    for (const name of STARTERS) addRow.run(guildId, name, PLANET);
    return settingsRow.get(guildId);
  }
  const list = (guildId) => { settings(guildId); return allRows.all(guildId); };
  const get = (guildId, id) => oneRow.get(guildId, Number(id));
  const setSetting = (guildId, column, value) => {
    settings(guildId);
    db.prepare(`UPDATE guide_settings SET ${column} = ? WHERE guild_id = ?`).run(value, guildId);
  };

  const note = (body) => views.card('Guides', [body], { ephemeral: true });
  const isOwner = (i) => permissions.isAdmin(i.guild, i.user.id);
  const hasPremium = (i) => {
    const role = settings(i.guildId).premium_role_id;
    return isOwner(i) || Boolean(role && i.member?.roles?.cache.has(role));
  };
  const panel = (guildId) => views.card('Owner Guides', [settings(guildId).intro || INTRO], {
    rows: [views.row(views.button('g:open', 'Browse Guides', ButtonStyle.Primary))],
  });

  function picker(i) {
    const guides = list(i.guildId);
    if (!guides.length) return note('There are no guides yet.');
    return views.card('Pick a guide', ['Choose one from the list below.'], {
      ephemeral: true,
      rows: [views.row(new StringSelectMenuBuilder().setCustomId('g:pick').setPlaceholder('Choose a guide')
        .addOptions(guides.slice(0, MAX_GUIDES).map((g) => {
          const emoji = optionEmoji(g.emoji, i.client);
          return { label: g.name, value: String(g.id), ...(emoji && { emoji }) };
        })))],
    });
  }

  function read(i, id, tier, page = 0) {
    const guide = get(i.guildId, id);
    if (!guide) return note('That guide was removed.');
    const premium = tier === 'premium';
    if (premium && !hasPremium(i)) return note('The premium version needs premium access.');
    const all = pages((premium ? guide.premium : guide.free) || '*This guide has not been written yet.*');
    const current = Math.min(Math.max(page, 0), all.length - 1);
    const items = [];
    if (all.length > 1) {
      items.push(
        views.button(`g:read:${guide.id}:${tier}:${current - 1}`, 'Previous', ButtonStyle.Secondary, current === 0),
        views.button(`g:read:${guide.id}:${tier}:${current + 1}`, `Next (${current + 1}/${all.length})`, ButtonStyle.Secondary, current >= all.length - 1),
      );
    }
    const blocks = [all[current]];
    if (premium) items.push(views.button(`g:read:${guide.id}:free:0`, 'Free version'));
    else if (guide.premium) {
      if (hasPremium(i)) items.push(views.button(`g:read:${guide.id}:premium:0`, 'Premium version', ButtonStyle.Primary));
      else blocks.push('-# A premium version of this guide is available to members with premium access.');
    }
    return views.card(`${views.safe(guide.name)}${premium ? ' · Premium' : ''}`, blocks, {
      emoji: guide.emoji, ephemeral: true, rows: items.length ? [views.row(...items)] : [],
    });
  }

  /** Saves guide or intro text and returns the reply. Empty text clears it. */
  function save(guildId, target, tier, raw) {
    const text = raw.replace(/\r\n/g, '\n').trim();
    const max = target === 'intro' ? MAX_INTRO : MAX_CONTENT;
    if (text.length > max) return note(`Too long: ${max} characters at most.`);
    if (target === 'intro') {
      setSetting(guildId, 'intro', text || null);
      return note(text ? 'Panel text saved. Send the panel again to show it.' : 'Panel text is back to the default. Send the panel again to show it.');
    }
    const guide = get(guildId, target);
    if (!guide) return note('That guide was removed.');
    const column = tier === 'premium' ? 'premium' : 'free';
    db.prepare(`UPDATE guides SET ${column} = ? WHERE id = ?`).run(text || null, guide.id);
    const warn = column === 'premium' && text && !settings(guildId).premium_role_id
      ? '\nNo premium role is set yet, so only the owner and developer can read it. Use `/guide premiumrole`.' : '';
    return note(`${text ? 'Saved' : 'Cleared'} the ${column} version of **${views.safe(guide.name)}**.${warn}`);
  }

  function editor(target, tier, title, existing = '') {
    const max = target === 'intro' ? MAX_INTRO : 4000;
    const input = new TextInputBuilder().setCustomId('text').setStyle(TextInputStyle.Paragraph).setMaxLength(max)
      .setLabel('Text (markdown works)')
      // Text too long to prefill must not be wiped by an empty submit.
      .setRequired(existing.length > max);
    if (existing && existing.length <= max) input.setValue(existing);
    return new ModalBuilder().setCustomId(`gm:${target}:${tier}`).setTitle(title.slice(0, 45))
      .addComponents(new ActionRowBuilder().addComponents(input));
  }

  async function fromFile(i, file, target, tier) {
    if (file.size > 80_000) return i.reply(note('The file is too large.'));
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    let result;
    try {
      const response = await fetch(file.url, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      result = save(i.guildId, target, tier, await response.text());
    } catch {
      result = note('I could not download that file. Try again.');
    }
    return i.editReply({ ...result, flags: MessageFlags.IsComponentsV2 });
  }

  const handlers = {
    async panel(i) {
      const channelId = i.options.getChannel('channel')?.id ?? i.channelId;
      const channel = await i.guild.channels.fetch(channelId).catch(() => null);
      if (!channel?.send) return i.reply(note('I cannot find that channel.'));
      try {
        await channel.send(panel(i.guildId));
      } catch (error) {
        console.warn(`Guide panel failed: ${error.message}`);
        return i.reply(note('I could not post there. Check that I can Send Messages and Attach Files.'));
      }
      return i.reply(note(`Panel posted in <#${channelId}>.`));
    },
    async add(i) {
      const name = i.options.getString('name', true).trim();
      const emoji = i.options.getString('emoji')?.trim() || PLANET;
      if (!name) return i.reply(note('Give the guide a name.'));
      if (!isEmoji(emoji)) return i.reply(note('The emoji must be a single emoji.'));
      const guides = list(i.guildId);
      if (guides.length >= MAX_GUIDES) return i.reply(note(`${MAX_GUIDES} guides at most. Remove one first.`));
      if (guides.some((g) => g.name.toLowerCase() === name.toLowerCase())) return i.reply(note('A guide with that name already exists.'));
      addRow.run(i.guildId, name, emoji);
      return i.reply(note(`Added **${views.safe(name)}**. Fill it with \`/guide content\`.`));
    },
    async remove(i) {
      const guide = get(i.guildId, i.options.getString('guide', true));
      if (!guide) return i.reply(note('Pick a guide from the list.'));
      db.prepare('DELETE FROM guides WHERE id = ?').run(guide.id);
      return i.reply(note(`Removed **${views.safe(guide.name)}**.`));
    },
    async content(i) {
      const guide = get(i.guildId, i.options.getString('guide', true));
      if (!guide) return i.reply(note('Pick a guide from the list.'));
      const tier = i.options.getString('version') ?? 'free';
      const file = i.options.getAttachment('file');
      if (file) return fromFile(i, file, guide.id, tier);
      return i.showModal(editor(guide.id, tier, `${guide.name} (${tier})`, guide[tier] ?? ''));
    },
    async intro(i) {
      const file = i.options.getAttachment('file');
      if (file) return fromFile(i, file, 'intro', 'free');
      return i.showModal(editor('intro', 'free', 'Guide panel text', settings(i.guildId).intro || INTRO));
    },
    async premiumrole(i) {
      const role = i.options.getRole('role', true);
      if (role.id === i.guildId) return i.reply(note('Pick a real role, not everyone.'));
      setSetting(i.guildId, 'premium_role_id', role.id);
      return i.reply(note(`<@&${role.id}> can now read premium guides.`));
    },
  };

  return {
    list,
    command(i) {
      if (!isOwner(i)) return i.reply(note('Only the owner or developer can manage guides.'));
      return handlers[i.options.getSubcommand()](i);
    },
    autocomplete(i) {
      if (!isOwner(i)) return i.respond([]);
      const typed = i.options.getFocused().toLowerCase();
      return i.respond(list(i.guildId).filter((g) => g.name.toLowerCase().includes(typed))
        .slice(0, 25).map((g) => ({ name: g.name, value: String(g.id) })));
    },
    /** Public controls on the panel (g:*). */
    component(i, [action, id, tier, page]) {
      if (action === 'open') return i.reply(picker(i));
      const result = action === 'pick' ? read(i, i.values[0], 'free') : read(i, id, tier, Number(page));
      return i.update({ ...result, flags: MessageFlags.IsComponentsV2 });
    },
    /** Text editor forms (gm:*). */
    submit(i, [target, tier]) {
      if (!isOwner(i)) return i.reply(note('Only the owner or developer can manage guides.'));
      return i.reply(save(i.guildId, target, tier, i.fields.getTextInputValue('text')));
    },
  };
}

module.exports = { createGuides };
