'use strict';

const {
  StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ButtonStyle, MessageFlags,
} = require('discord.js');
const views = require('../network/views');
const { EMOJI } = require('../../utils/ui');

const PLANET = '<:Planet:1482370932377911516>';
const STARTERS = [['free', 'Growing Network?'], ['free', 'Building Repute'], ['premium', 'Building Your Own Ocm']];
const MAX_GUIDES = 25; // one dropdown
const MAX_CONTENT = 20_000;
const MAX_INTRO = 2500;
const PAGE = 3500;
const LISTED = 10; // premium names shown on the free panel

const INTROS = {
  free: [
    'Running a server is more than making channels and waiting for people to show up. These guides are written for **server owners** who want to grow with a plan instead of guessing.',
    '**What are they?**\nShort, focused write-ups from Owners Society. Each one covers a single topic, so you can go straight to the thing you are stuck on and skip the rest.',
    '**How to read them**\nPress **Browse Guides**, then pick a guide from the dropdown. It opens privately, so only you can see it. New guides show up in the same list as they are added.',
    '**Want more?**\nThe **premium** guides are better, more detailed ones with their own private channel. Press **Get Premium** to open a ticket.',
  ].join('\n\n'),
  premium: [
    'Welcome to the **premium** side of the Owners Society guides. Thank you for supporting us.',
    '**What is here?**\nBetter, more detailed guides for owners who are serious about building their server.',
    '**How to read them**\nPress **Browse Premium Guides** and pick one from the dropdown. It opens privately, and new guides appear in the same list as they are added.',
    '-# These guides are for premium members. Please do not copy or share them.',
  ].join('\n\n'),
};
const introColumn = (tier) => (tier === 'premium' ? 'premium_intro' : 'free_intro');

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
  const tierRows = db.prepare('SELECT * FROM guides WHERE guild_id = ? AND tier = ? ORDER BY id');
  const allRows = db.prepare('SELECT * FROM guides WHERE guild_id = ? ORDER BY tier, id');
  const oneRow = db.prepare('SELECT * FROM guides WHERE guild_id = ? AND id = ?');
  const addRow = db.prepare('INSERT OR IGNORE INTO guides (guild_id, tier, name, emoji) VALUES (?, ?, ?, ?)');
  const member = db.prepare('SELECT 1 FROM premium_members WHERE guild_id = ? AND user_id = ?');

  /** The starter guides are created once, so removing them sticks. */
  function settings(guildId) {
    const found = settingsRow.get(guildId);
    if (found) return found;
    db.prepare('INSERT INTO guide_settings (guild_id) VALUES (?)').run(guildId);
    for (const [tier, name] of STARTERS) addRow.run(guildId, tier, name, PLANET);
    return settingsRow.get(guildId);
  }
  const list = (guildId, tier) => { settings(guildId); return tier ? tierRows.all(guildId, tier) : allRows.all(guildId); };
  const get = (guildId, id) => oneRow.get(guildId, Number(id));
  const setSetting = (guildId, column, value) => {
    settings(guildId);
    db.prepare(`UPDATE guide_settings SET ${column} = ? WHERE guild_id = ?`).run(value, guildId);
  };

  const note = (body) => views.card('Guides', [body], { ephemeral: true });
  const isOwner = (i) => permissions.isAdmin(i.guild, i.user.id);
  const hasPremium = (i) => {
    const role = settings(i.guildId).premium_role_id;
    return isOwner(i) || Boolean(member.get(i.guildId, i.user.id)) || Boolean(role && i.member?.roles?.cache.has(role));
  };

  function panel(guildId, tier) {
    const premium = tier === 'premium';
    const blocks = [settings(guildId)[introColumn(tier)] || INTROS[tier]];
    const extra = premium ? [] : list(guildId, 'premium');
    if (extra.length) {
      const names = extra.slice(0, LISTED).map((g) => `${g.emoji} **${views.safe(g.name)}**`);
      if (extra.length > LISTED) names.push(`…and ${extra.length - LISTED} more`);
      blocks.push(`### Premium guides\n${names.join('\n')}`);
    }
    const buttons = premium
      ? [views.button('g:open:premium', 'Browse Premium Guides', ButtonStyle.Primary)]
      : [views.button('g:open:free', 'Browse Guides', ButtonStyle.Primary), views.button('g:buy', 'Get Premium', ButtonStyle.Success)];
    return views.card(premium ? 'Premium Owner Guides' : 'Owner Guides', blocks, { rows: [views.row(...buttons)] });
  }

  function picker(i, tier) {
    if (tier === 'premium' && !hasPremium(i)) return note('These guides need premium access.');
    const guides = list(i.guildId, tier);
    if (!guides.length) return note('There are no guides here yet.');
    return views.card('Pick a guide', ['Choose one from the list below.'], {
      ephemeral: true,
      rows: [views.row(new StringSelectMenuBuilder().setCustomId('g:pick').setPlaceholder('Choose a guide')
        .addOptions(guides.slice(0, MAX_GUIDES).map((g) => {
          const emoji = optionEmoji(g.emoji, i.client);
          return { label: g.name, value: String(g.id), ...(emoji && { emoji }) };
        })))],
    });
  }

  function read(i, id, page = 0) {
    const guide = get(i.guildId, id);
    if (!guide) return note('That guide was removed.');
    if (guide.tier === 'premium' && !hasPremium(i)) return note('This guide needs premium access.');
    const all = pages(guide.content || '*This guide has not been written yet.*');
    const current = Math.min(Math.max(page, 0), all.length - 1);
    const rows = all.length > 1 ? [views.row(
      views.button(`g:read:${guide.id}:${current - 1}`, 'Previous', ButtonStyle.Secondary, current === 0),
      views.button(`g:read:${guide.id}:${current + 1}`, `Next (${current + 1}/${all.length})`, ButtonStyle.Secondary, current >= all.length - 1),
    )] : [];
    return views.card(views.safe(guide.name), [all[current]], { emoji: guide.emoji, ephemeral: true, rows });
  }

  /** Saves guide or panel text and returns the reply. Empty text clears it. */
  function save(guildId, kind, key, raw) {
    const text = raw.replace(/\r\n/g, '\n').trim();
    const max = kind === 'intro' ? MAX_INTRO : MAX_CONTENT;
    if (text.length > max) return note(`Too long: ${max} characters at most.`);
    if (kind === 'intro') {
      setSetting(guildId, introColumn(key), text || null);
      return note(`${text ? 'Panel text saved' : 'Panel text is back to the default'}. Send the panel again to show it.`);
    }
    const guide = get(guildId, key);
    if (!guide) return note('That guide was removed.');
    db.prepare('UPDATE guides SET content = ? WHERE id = ?').run(text || null, guide.id);
    return note(`${text ? 'Saved' : 'Cleared'} **${views.safe(guide.name)}**.`);
  }

  function editor(kind, key, title, existing = '') {
    const max = kind === 'intro' ? MAX_INTRO : 4000;
    const input = new TextInputBuilder().setCustomId('text').setStyle(TextInputStyle.Paragraph).setMaxLength(max)
      .setLabel('Text (markdown works)')
      // Text too long to prefill must not be wiped by an empty submit.
      .setRequired(existing.length > max);
    if (existing && existing.length <= max) input.setValue(existing);
    return new ModalBuilder().setCustomId(`gm:${kind}:${key}`).setTitle(title.slice(0, 45))
      .addComponents(new ActionRowBuilder().addComponents(input));
  }

  async function fromFile(i, file, kind, key) {
    if (file.size > 80_000) return i.reply(note('The file is too large.'));
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    let result;
    try {
      const response = await fetch(file.url, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      result = save(i.guildId, kind, key, await response.text());
    } catch {
      result = note('I could not download that file. Try again.');
    }
    return i.editReply({ ...result, flags: MessageFlags.IsComponentsV2 });
  }

  const version = (i) => i.options.getString('version') ?? 'free';

  const handlers = {
    async panel(i) {
      const tier = version(i);
      const fallback = (tier === 'premium' && settings(i.guildId).premium_channel_id) || i.channelId;
      const channelId = i.options.getChannel('channel')?.id ?? fallback;
      const channel = await i.guild.channels.fetch(channelId).catch(() => null);
      if (!channel?.send) return i.reply(note('I cannot find that channel.'));
      try {
        await channel.send(panel(i.guildId, tier));
      } catch (error) {
        console.warn(`Guide panel failed: ${error.message}`);
        return i.reply(note('I could not post there. Check that I can Send Messages and Attach Files.'));
      }
      return i.reply(note(`Panel posted in <#${channelId}>.`));
    },
    async add(i) {
      const tier = version(i);
      const name = i.options.getString('name', true).trim();
      const emoji = i.options.getString('emoji')?.trim() || PLANET;
      if (!name) return i.reply(note('Give the guide a name.'));
      if (!isEmoji(emoji)) return i.reply(note('The emoji must be a single emoji.'));
      if (list(i.guildId, tier).length >= MAX_GUIDES) return i.reply(note(`${MAX_GUIDES} ${tier} guides at most. Remove one first.`));
      if (list(i.guildId).some((g) => g.name.toLowerCase() === name.toLowerCase())) return i.reply(note('A guide with that name already exists.'));
      addRow.run(i.guildId, tier, name, emoji);
      return i.reply(note(`Added the ${tier} guide **${views.safe(name)}**. Fill it with \`/guide content\`.`));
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
      const file = i.options.getAttachment('file');
      if (file) return fromFile(i, file, 'guide', guide.id);
      return i.showModal(editor('guide', guide.id, guide.name, guide.content ?? ''));
    },
    async intro(i) {
      const tier = version(i);
      const file = i.options.getAttachment('file');
      if (file) return fromFile(i, file, 'intro', tier);
      return i.showModal(editor('intro', tier, `Panel text (${tier})`, settings(i.guildId)[introColumn(tier)] || INTROS[tier]));
    },
  };

  return {
    list, settings, setSetting, hasPremium,
    command(i) {
      if (!isOwner(i)) return i.reply(note('Only the owner or developer can manage guides.'));
      return handlers[i.options.getSubcommand()](i);
    },
    autocomplete(i) {
      if (!isOwner(i)) return i.respond([]);
      const typed = i.options.getFocused().toLowerCase();
      return i.respond(list(i.guildId)
        .map((g) => ({ name: `${g.tier === 'premium' ? 'Premium' : 'Free'} · ${g.name}`, value: String(g.id) }))
        .filter((o) => o.name.toLowerCase().includes(typed)).slice(0, 25));
    },
    /** Public controls on the panels (g:*). */
    component(i, [action, a, b]) {
      if (action === 'open') return i.reply(picker(i, a));
      const result = action === 'pick' ? read(i, i.values[0]) : read(i, a, Number(b));
      return i.update({ ...result, flags: MessageFlags.IsComponentsV2 });
    },
    /** Text editor forms (gm:*). */
    submit(i, [kind, key]) {
      if (!isOwner(i)) return i.reply(note('Only the owner or developer can manage guides.'));
      return i.reply(save(i.guildId, kind, key, i.fields.getTextInputValue('text')));
    },
  };
}

module.exports = { createGuides };
