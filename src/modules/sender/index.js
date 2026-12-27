'use strict';

const {
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SectionBuilder, ThumbnailBuilder, MediaGalleryBuilder,
  MediaGalleryItemBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, ModalBuilder,
  TextInputBuilder, TextInputStyle, MessageFlags,
} = require('discord.js');
const brand = require('../../utils/brand');
const { panel, EMOJI } = require('../../utils/ui');
const { normalize, parseColor, isUrl, isPlain, LIMITS } = require('./format');

const text = (content) => new TextDisplayBuilder().setContent(content);
const note = (body) => panel('Sender', body, { ephemeral: true });
const emptyDraft = () => ({ fields: [], buttons: [], options: [] });

/** Builds the message. panelId null means a preview whose controls are disabled. */
function render(data, panelId, { guildIcon = null } = {}) {
  if (isPlain(data)) return { content: data.content, allowedMentions: { parse: [] } };
  const container = new ContainerBuilder();
  const thumb = data.thumbnail === false ? { url: null, files: [] }
    : data.thumbnail ? { url: data.thumbnail, files: [] } : brand.thumbnail(guildIcon);
  const head = [data.title && `## ${data.title}`, data.description, data.content].filter(Boolean).join('\n') || '\u200b';
  if (thumb.url) {
    container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(head))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumb.url)));
  } else container.addTextDisplayComponents(text(head));
  if (data.fields.length) {
    container.addSeparatorComponents(new SeparatorBuilder())
      .addTextDisplayComponents(text(data.fields.map((f) => `**${f.name}**\n${f.value}`).join('\n')));
  }
  if (data.image) {
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(data.image)));
  }
  if (data.options.length) {
    container.addActionRowComponents(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
      .setCustomId(panelId ? `e:${panelId}:s` : 'eb:preview:s').setPlaceholder('Choose an option').setDisabled(!panelId)
      .addOptions(data.options.map((o, i) => ({ label: o.label.slice(0, 100), value: String(i), ...(o.description && { description: o.description }) })))));
  }
  if (data.buttons.length) {
    container.addActionRowComponents(new ActionRowBuilder().addComponents(data.buttons.map((b, i) => (b.url
      ? new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(b.label).setURL(b.url)
      : new ButtonBuilder().setStyle(ButtonStyle.Secondary).setLabel(b.label)
        .setCustomId(panelId ? `e:${panelId}:b${i}` : `eb:preview:b${i}`).setDisabled(!panelId)))));
  }
  const files = [...thumb.files, ...brand.decorate(container, data.color ?? brand.color())];
  return { components: [container], files, attachments: [], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } };
}

const FORMS = {
  text: ['Title and text', [['title', 'Title', false, false], ['description', 'Text', true, false]]],
  images: ['Images', [['thumbnail', 'Thumbnail link (blank = default)', false, false], ['image', 'Large image link', false, false]]],
  color: ['Line colour', [['color', 'Hex colour, e.g. #5865F2', false, true]]],
  plain: ['Plain message', [['content', 'Message text', true, true]]],
  link: ['Link button', [['label', 'Button label', false, true], ['url', 'Link', false, true]]],
  reply: ['Reply button', [['label', 'Button label', false, true], ['reply', 'Private reply when pressed', true, true]]],
  option: ['Dropdown option', [['label', 'Option label', false, true], ['reply', 'Private reply when chosen', true, true]]],
};

function createSender({ db, permissions }) {
  const insert = db.prepare('INSERT INTO panels (guild_id, data, created_by, created_at) VALUES (?, ?, ?, ?)');
  const find = db.prepare('SELECT data FROM panels WHERE id = ? AND guild_id = ?');
  const forget = db.prepare('DELETE FROM panels WHERE id = ?');
  const drafts = new Map(); // unsent drafts only; lost on restart
  const iconOf = (guild) => guild.iconURL?.({ extension: 'png', size: 256 }) ?? null;

  async function send(i, channelId, data) {
    const channel = await i.guild.channels.fetch(channelId).catch(() => null);
    if (!channel?.send) return 'I cannot find that channel.';
    const interactive = data.options.length || data.buttons.some((b) => b.reply);
    const id = interactive ? Number(insert.run(i.guildId, JSON.stringify(data), i.user.id, Date.now()).lastInsertRowid) : 0;
    try {
      await channel.send(render(data, id, { guildIcon: iconOf(i.guild) }));
    } catch (error) {
      if (id) forget.run(id);
      console.warn(`Send failed: ${error.message}`);
      return 'Discord rejected the message. Check my permissions (Send Messages, Attach Files) and any image links.';
    }
    return `Sent to <#${channelId}>.`;
  }

  function builder(draft) {
    const empty = !draft.data.title && !draft.data.description && !draft.data.content && !draft.data.image;
    const data = empty ? { ...draft.data, description: '*Nothing yet. Pick what to add below.*' } : draft.data;
    const preview = isPlain(data)
      ? render({ ...data, description: data.content, content: undefined }, null, { guildIcon: null })
      : render(data, null, { guildIcon: draft.icon });
    const controls = [
      new ActionRowBuilder().addComponents(new StringSelectMenuBuilder().setCustomId('eb:pick').setPlaceholder('Add or edit…')
        .addOptions([...Object.entries(FORMS).map(([value, [label]]) => ({ label, value })), { label: 'Remove all buttons and options', value: 'clear' }])),
      new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId('eb:send').setLabel('Send').setStyle(ButtonStyle.Success).setDisabled(empty),
        new ButtonBuilder().setCustomId('eb:cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
      ),
    ];
    return { ...preview, components: [...preview.components, ...controls], flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral };
  }
  const redraw = (i, draft) => i.update({ ...builder(draft), flags: MessageFlags.IsComponentsV2 });

  function modal(id, title, inputs, values = {}) {
    return new ModalBuilder().setCustomId(id).setTitle(title).addComponents(inputs.map(([key, label, long, required]) => {
      const input = new TextInputBuilder().setCustomId(key).setLabel(label).setRequired(required)
        .setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short)
        .setMaxLength(key === 'description' ? 3500 : key === 'json' ? 4000 : key === 'title' ? LIMITS.title : key === 'label' ? 80 : long ? 2000 : 512);
      const value = values[key];
      // The colour is stored as a number but typed as hex.
      if (value || value === 0) input.setValue(key === 'color' ? `#${value.toString(16).padStart(6, '0')}` : String(value));
      return new ActionRowBuilder().addComponents(input);
    }));
  }

  /** Applies a submitted builder form. Returns an error message or null. */
  function apply(data, form, get) {
    if (form === 'text') { data.title = get('title').trim(); data.description = get('description').trim(); }
    if (form === 'plain') data.content = get('content').trim();
    if (form === 'images') {
      for (const key of ['thumbnail', 'image']) {
        const value = get(key).trim();
        if (value && !isUrl(value)) return 'Image links must start with http(s).';
        data[key] = value || undefined;
      }
    }
    if (form === 'color') {
      const value = parseColor(get('color'));
      if (value === null) return 'Use a hex colour like #5865F2.';
      data.color = value;
    }
    if (form === 'link') {
      if (data.buttons.length >= LIMITS.buttons) return 'Five buttons at most.';
      if (!isUrl(get('url').trim())) return 'Links must start with http(s).';
      data.buttons.push({ label: get('label'), url: get('url').trim() });
    }
    if (form === 'reply') {
      if (data.buttons.length >= LIMITS.buttons) return 'Five buttons at most.';
      data.buttons.push({ label: get('label'), reply: get('reply') });
    }
    if (form === 'option') {
      if (data.options.length >= LIMITS.options) return 'Twenty-five options at most.';
      data.options.push({ label: get('label'), reply: get('reply') });
    }
    return null;
  }

  async function fromJson(i, channelId, raw) {
    let data;
    try {
      data = normalize(JSON.parse(raw));
    } catch (error) {
      return note(error instanceof SyntaxError ? `That is not valid JSON: ${error.message.slice(0, 200)}` : error.message);
    }
    return note(await send(i, channelId, data));
  }

  return {
    async command(i) {
      if (!permissions.isAdmin(i.guild, i.user.id)) return i.reply(note('Only the owner or developer can send messages.'));
      const channelId = i.options.getChannel('channel')?.id ?? i.channelId;
      if (i.options.getSubcommand() === 'create') {
        const draft = { channelId, data: emptyDraft(), icon: iconOf(i.guild) };
        drafts.set(i.user.id, draft);
        return i.reply(builder(draft));
      }
      const file = i.options.getAttachment('file');
      if (!file) {
        return i.showModal(modal(`eb:json:${channelId}`, 'Send from JSON', [['json', 'JSON', true, true]]));
      }
      if (file.size > 20_000) return i.reply(note('The file is too large (20 KB at most).'));
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const raw = await (await fetch(file.url, { signal: AbortSignal.timeout(8000) })).text();
      return i.editReply({ ...await fromJson(i, channelId, raw), flags: MessageFlags.IsComponentsV2 });
    },

    /** Builder controls and forms (eb:*). */
    async builderAction(i, [action, extra]) {
      if (!permissions.isAdmin(i.guild, i.user.id)) return i.reply(note('Only the owner or developer can do that.'));
      if (action === 'json') {
        await i.deferReply({ flags: MessageFlags.Ephemeral });
        const sent = await fromJson(i, extra, i.fields.getTextInputValue('json'));
        return i.editReply({ ...sent, flags: MessageFlags.IsComponentsV2 });
      }
      const draft = drafts.get(i.user.id);
      if (!draft) return i.reply(note('That draft expired. Run `/embed create` again.'));
      if (action === 'pick') {
        const form = i.values[0];
        if (form === 'clear') { draft.data.buttons = []; draft.data.options = []; return redraw(i, draft); }
        return i.showModal(modal(`eb:form:${form}`, ...FORMS[form], draft.data));
      }
      if (action === 'form') {
        const problem = apply(draft.data, extra, (key) => i.fields.getTextInputValue(key));
        return problem ? i.reply(note(problem)) : redraw(i, draft);
      }
      if (action === 'cancel') {
        drafts.delete(i.user.id);
        return i.update({ ...note('Draft discarded.'), flags: MessageFlags.IsComponentsV2 });
      }
      if (action === 'send') {
        let data;
        try {
          data = normalize(draft.data);
        } catch (error) {
          return i.reply(note(error.message));
        }
        await i.deferUpdate();
        const result = await send(i, draft.channelId, data);
        if (result.startsWith('Sent')) drafts.delete(i.user.id);
        return i.followUp(note(result));
      }
      return undefined;
    },

    /** Buttons and dropdowns on sent messages (e:*). */
    async press(i, [panelId, control]) {
      const row = find.get(Number(panelId), i.guildId);
      if (!row) return i.reply(note('This message is no longer active.'));
      const data = JSON.parse(row.data);
      const item = control === 's' ? data.options[Number(i.values[0])] : data.buttons[Number(control.slice(1))];
      if (!item?.reply) return i.reply(note('Nothing to show.'));
      return i.reply(panel(item.label, item.reply, { emoji: EMOJI.forward, ephemeral: true }));
    },
  };
}

module.exports = { createSender, render };
