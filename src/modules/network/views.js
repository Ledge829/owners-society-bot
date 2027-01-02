'use strict';

const {
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, SectionBuilder, ThumbnailBuilder, MessageFlags, MediaGalleryBuilder, MediaGalleryItemBuilder,
} = require('discord.js');
const { EMOJI } = require('../../utils/ui');
const brand = require('../../utils/brand');
const copy = require('./copy');
const { MIN_MEMBERS } = require('./service');

const PAGE = 25;
const num = (n) => n.toLocaleString('en-US');
const safe = (text) => String(text).slice(0, 60).replace(/([*_~`|\\<>@#[\]()])/g, '\\$1');

const text = (content) => new TextDisplayBuilder().setContent(content);

/** Every card: heading, divided blocks, optional thumbnail, then the shared line and footer. */
function card(title, blocks, { rows = [], emoji = EMOJI.logo, ephemeral = false, thumbnail = null, thumbnailUrl = null, image = null } = {}) {
  const container = new ContainerBuilder();
  const [first = '', ...rest] = blocks;
  const head = `## ${emoji ? `${emoji} ` : ''}${title}\n${first}`;
  // thumbnailUrl is always shown as is (someone's avatar); thumbnail can be replaced by /brand.
  const thumb = thumbnailUrl ? { url: thumbnailUrl, files: [] }
    : thumbnail ? brand.thumbnail(thumbnail.fallback) : { url: null, files: [] };
  if (thumb.url) {
    container.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(head))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumb.url)));
  } else container.addTextDisplayComponents(text(head));
  for (const block of rest) {
    container.addSeparatorComponents(new SeparatorBuilder()).addTextDisplayComponents(text(block));
  }
  if (image) {
    container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(`attachment://${image.name}`),
    ));
  }
  for (const actions of rows) container.addActionRowComponents(actions);
  const files = [...(thumb.url ? thumb.files : []), ...(image ? [image.file] : []), ...brand.decorate(container)];
  const flags = ephemeral ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral : MessageFlags.IsComponentsV2;
  return { components: [container], files, attachments: [], flags };
}

/** Server icon, used when no thumbnail has been set with /brand. */
function brandOf(guild) {
  return { thumbnail: { fallback: guild?.iconURL?.({ extension: 'png', size: 256 }) ?? null } };
}

const row = (...items) => new ActionRowBuilder().addComponents(...items);
const button = (id, label, style = ButtonStyle.Secondary, disabled = false) => new ButtonBuilder()
  .setCustomId(id).setLabel(label).setStyle(style).setDisabled(disabled);

/** Keeps a list inside Discord's per-message text limit. */
function listing(lines, empty) {
  if (!lines.length) return empty;
  const kept = [];
  let size = 0;
  for (const line of lines) {
    if (size + line.length > 1300) break;
    kept.push(line);
    size += line.length + 1;
  }
  if (kept.length < lines.length) kept.push(`-# …and ${lines.length - kept.length} more`);
  return kept.join('\n');
}

const countText = (n) => (n === null ? 'count unavailable' : `~${num(n)} members`);
const verifiedLines = (servers) => servers.map(
  (s) => `${EMOJI.forward} **${safe(s.name)}** · ${countText(s.member_count)}${s.invalid ? ' · (invalid)' : ''}`,
);

const short = (n) => (n >= 1e6 ? `${n / 1e6}M` : n >= 1e3 ? `${n / 1e3}K` : String(n));

function progress(total, thresholds) {
  const next = thresholds.find((t) => t.members > total);
  if (!next) return thresholds.length ? '**All network milestones reached**' : '';
  const filled = Math.min(10, Math.floor((total / next.members) * 10));
  return `**Next milestone: ${short(next.members)}**\n${'▰'.repeat(filled)}${'▱'.repeat(10 - filled)}  ${num(total)} / ${num(next.members)}`;
}

const link = (code) => (code ? ` (\`discord.gg/${code}\`)` : '');
const serverLine = (s) => `${EMOJI.forward} **${safe(s.name)}** — ${s.member_count === null ? 'count unavailable' : `${num(s.member_count)} members`}${link(s.invite_code)}${s.invalid ? ' **(invalid)**' : ''}`;

function ticketPanel(brand) {
  return card(copy.panelTitle, [copy.panelBody], {
    ...brand,
    rows: [row(button('net:open', 'Verify My Network', ButtonStyle.Primary))],
  });
}

function opening(ticketId, ownerId, staffRoleId, thresholds, verifiedRoleId, brand) {
  const roles = [
    `${EMOJI.forward} ${verifiedRoleId ? `<@&${verifiedRoleId}>` : '**Verified**'} — ${short(MIN_MEMBERS)}+`,
    ...thresholds.map((t) => `${EMOJI.forward} ${t.role_id ? `<@&${t.role_id}>` : `**${short(t.members)} milestone**`} — ${short(t.members)}+`),
  ].join('\n');
  return card(copy.openTitle, [
    `<@${ownerId}> · <@&${staffRoleId}>\n\n${copy.openIntro(num(MIN_MEMBERS))}\n\n${copy.openHow}\n\n${copy.openNext}`,
    `**${copy.rolesTitle}**\n${roles}\n-# Roles are granted by staff.`,
    `**${copy.buttonsTitle}**\n${copy.buttons.map((b) => `- ${b}`).join('\n')}`,
  ], { ...brand, rows: [row(button(`net:close:${ticketId}`, 'Close', ButtonStyle.Danger))] });
}

/** The live "Servers Listed" message. Verified and pending stay visibly separate. */
function summary(ticket, servers, subs, total, thresholds) {
  const open = ticket.status === 'collecting';
  const pending = subs.filter((s) => s.status === 'pending');
  const combined = total + pending.reduce((n, s) => n + (s.member_count ?? 0), 0);
  const blocks = [];
  if (servers.length) blocks.push(`**Already verified**\n${listing(servers.map(serverLine), '')}`);
  blocks.push(`**Awaiting review**\n${listing(pending.map(serverLine), copy.listEmpty)}`);
  blocks.push([
    `### Combined Total\n**${num(combined)}** members`,
    `-# Verified: ${num(total)} · Awaiting review: ${num(combined - total)}`,
    combined < MIN_MEMBERS ? `${EMOJI.warning} ${num(MIN_MEMBERS - combined)} more members needed to submit.` : progress(combined, thresholds),
  ].join('\n'));
  return card(copy.listTitle, blocks, {
    rows: [row(
      button(`net:done:${ticket.id}`, open ? 'Done' : 'Submission locked', ButtonStyle.Success, !open),
      button(`net:remove:${ticket.id}`, 'Remove Server', ButtonStyle.Secondary, !open || !pending.length),
    )],
  });
}

function removeMenu(ticketId, pending) {
  return card('Remove Server', ['Pick the server to take off your list.'], {
    ephemeral: true,
    rows: [row(new StringSelectMenuBuilder().setCustomId(`net:drop:${ticketId}`).setPlaceholder('Choose a server')
      .addOptions(pending.slice(0, 25).map((s) => ({ label: s.name.slice(0, 90), value: s.server_id }))))],
  });
}

function proofRequest(ticket) {
  return card(copy.proofTitle, [copy.proofBody], {
    rows: [row(button(`net:proof:${ticket.id}`, 'Send to Staff', ButtonStyle.Primary))],
  });
}

const inviteLine = (s) => `- ${safe(s.name)}\nhttps://discord.gg/${s.invite_code}${s.invalid ? '\n(invalid)' : ''}`;

/** /user servers: anyone's verified network, ten per page. */
function profile(userId, name, avatar, servers, total, page) {
  const pages = Math.max(1, Math.ceil(servers.length / 10));
  const current = Math.min(Math.max(page, 0), pages - 1);
  const blocks = [
    listing(servers.slice(current * 10, current * 10 + 10).map(inviteLine), 'No verified servers yet.'),
    `### Total Network\n**${num(total)}** Members`,
  ];
  const rows = pages > 1 ? [row(
    button(`user:${userId}:${current - 1}`, 'Previous', ButtonStyle.Secondary, current === 0),
    button(`user:${userId}:${current + 1}`, `Next (${current + 1}/${pages})`, ButtonStyle.Secondary, current >= pages - 1),
  )] : [];
  return card(`${safe(name)}'s Network`, blocks, { emoji: '', thumbnail: { fallback: avatar }, rows });
}

function staffReview(ticket, staffRoleId, subs, total) {
  const pending = subs.reduce((n, s) => n + (s.member_count ?? 0), 0);
  const proof = JSON.parse(ticket.proof_links).map((link, i) => `[Proof ${i + 1}](${link})`).join(' · ');
  return card('Staff Review', [
    `<@&${staffRoleId}> · submitted by <@${ticket.owner_id}>`,
    `**New servers**\n${listing(subs.map((s) => `${safe(s.name)} · ${countText(s.member_count)} · [invite](https://discord.gg/${s.invite_code})`), 'None')}`,
    `**Currently verified:** ${num(total)}\n**Proposed total:** ${num(total + pending)}\n**Proof:** ${proof}`,
  ], { rows: [row(button(`net:review:${ticket.id}`, 'Review', ButtonStyle.Primary))] });
}

/** Ephemeral staff console. Entries: new submissions first, then verified servers. */
function console_(ticket, subs, servers, total, { page = 0, selected = null, note = '' } = {}) {
  const submitted = new Set(subs.map((s) => s.server_id));
  const entries = [
    ...subs.map((s) => ({ id: s.server_id, name: s.name, count: s.member_count, state: s.status === 'pending' ? 'New · pending' : `New · ${s.status}` })),
    ...servers.filter((s) => !submitted.has(s.server_id))
      .map((s) => ({ id: s.server_id, name: s.name, count: s.member_count, state: s.invalid ? 'Previously verified · invalid' : 'Previously verified' })),
  ];
  const pages = Math.max(1, Math.ceil(entries.length / PAGE));
  const current = Math.min(Math.max(page, 0), pages - 1);
  const shown = entries.slice(current * PAGE, (current + 1) * PAGE);
  const chosen = entries.find((e) => e.id === selected);
  const rows = [];
  if (shown.length) {
    rows.push(row(new StringSelectMenuBuilder().setCustomId(`net:sel:${ticket.id}:${current}`).setPlaceholder('Choose a server')
      .addOptions(shown.map((e) => ({ label: e.name.slice(0, 90), value: e.id, description: `${e.state} · ${countText(e.count)}`, default: e.id === selected })))));
  }
  const act = (action, label, style) => button(`net:act:${ticket.id}:${action}:${selected ?? 'none'}`, label, style, !chosen);
  rows.push(row(act('verify', 'Verify', ButtonStyle.Success), act('only', 'Verify Only'), act('reject', 'Reject'), act('unverify', 'Unverify', ButtonStyle.Danger)));
  rows.push(row(
    button(`net:page:${ticket.id}:${current - 1}`, 'Previous', ButtonStyle.Secondary, current === 0),
    button(`net:page:${ticket.id}:${current + 1}`, 'Next', ButtonStyle.Secondary, current >= pages - 1),
    button(`net:finish:${ticket.id}`, 'Finish review', ButtonStyle.Primary),
  ));
  return card('Review servers', [
    `**Verified total:** ${num(total)}`,
    chosen ? `**Selected:** ${safe(chosen.name)} — ${chosen.state}` : 'Pick a server, then an action.',
    ...(note ? [note] : []),
  ], { rows, ephemeral: true });
}

function result(ticket, total, thresholds, staffRoleId, verifiedRoleId) {
  const eligible = thresholds.filter((t) => t.members <= total);
  const withRole = thresholds.filter((t) => t.role_id);
  const options = withRole.map((t) => ({ label: `${short(t.members)} milestone`, value: String(t.id), description: t.members <= total ? 'Eligible' : 'Exception (below threshold)' }));
  if (verifiedRoleId) options.unshift({ label: 'Verified', value: 'verified', description: total >= MIN_MEMBERS ? 'Eligible' : 'Exception (below 1K)' });
  const rows = [];
  if (ticket.role_step && options.length) {
    rows.push(row(new StringSelectMenuBuilder().setCustomId(`net:role:${ticket.id}`).setPlaceholder('Staff: assign a network role')
      .addOptions(options)));
  }
  return card('Review complete', [
    `<@${ticket.owner_id}>`,
    progress(total, thresholds),
    `**Eligible milestones:** ${eligible.map((t) => num(t.members)).join(', ') || 'None'}`,
    `-# <@&${staffRoleId}> decides roles. This ticket closes <t:${Math.floor(ticket.close_at / 1000)}:R>.`,
  ], { rows });
}

module.exports = {
  card, row, button, brandOf, ticketPanel, opening, summary, removeMenu, proofRequest, staffReview, console_,
  result, profile, num, safe,
};
