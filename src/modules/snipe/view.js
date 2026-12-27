'use strict';

const {
  ContainerBuilder, TextDisplayBuilder, SectionBuilder, ThumbnailBuilder, SeparatorBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
} = require('discord.js');
const { EMOJI } = require('../../utils/ui');
const brand = require('../../utils/brand');

const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
const quote = (text) => (text ? clip(text, 1100).replace(/^/gm, '> ') : '> *(no text)*');

function headline(event) {
  const by = event.actor_id ? `<@${event.actor_id}>` : 'Unknown';
  switch (event.type) {
    case 'automod': return 'Deleted by automod';
    case 'delete': return `Deleted by: ${by}`;
    case 'bulk': return 'Bulk deleted (actor unknown)';
    case 'edit': return 'Edited';
    default: return `Reaction ${event.emoji} by ${by} removed`;
  }
}

function snipeView(event, position, total, censor) {
  const body = [`### ${clip(event.author_name, 40).replace(/([*_~`|\\])/g, '\\$1')}`, `-# ${headline(event)}`];
  if (event.type === 'edit') {
    body.push('**Before**', quote(censor(event.content)), '**After**', quote(censor(event.new_content ?? '')));
  } else {
    body.push(quote(censor(event.content)));
  }

  const extra = [`**Sent by** <@${event.author_id}>`];
  if (event.reply_to_author_id) extra.push(`**Replying to** <@${event.reply_to_author_id}>`);
  const files = JSON.parse(event.attachments);
  if (files.length) extra.push(`**Attachments** ${files.slice(0, 5).map((f) => `[${clip(censor(f.name), 40)}](${f.url})`).join(' · ')}`);
  const embeds = JSON.parse(event.embeds).filter((e) => e.title || e.description);
  if (embeds.length) extra.push(`**Embed** ${clip(censor(embeds.map((e) => e.title || e.description).join(' · ')), 200)}`);

  const container = new ContainerBuilder()
    .addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(body.join('\n')))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(event.author_avatar)))
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(
      `${extra.join('\n')}\n-# ${EMOJI.logo} ${position}/${total} · <t:${Math.floor(event.created_at / 1000)}:f>`,
    ))
    .addActionRowComponents(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`snipe:${position - 1}:prev`).setLabel('Newer')
        .setStyle(ButtonStyle.Secondary).setDisabled(position <= 1),
      new ButtonBuilder().setCustomId(`snipe:${position + 1}:next`).setLabel('Older')
        .setStyle(ButtonStyle.Secondary).setDisabled(position >= total),
    ));

  const frame = brand.decorate(container);
  return { components: [container], files: frame, attachments: [], flags: MessageFlags.IsComponentsV2 };
}

module.exports = { snipeView };
