'use strict';

const {
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle,
  StringSelectMenuBuilder, MessageFlags,
} = require('discord.js');
const { ACCENT, EMOJI } = require('../../utils/ui');

const PAGE = 25;
const num = (n) => n.toLocaleString('en-US');
const safe = (text) => String(text).slice(0, 60).replace(/([*_~`|\\<>@#[\]()])/g, '\\$1');

function card(title, blocks, { rows = [], emoji = EMOJI.logo, ephemeral = false } = {}) {
  const container = new ContainerBuilder().setAccentColor(ACCENT)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${emoji} ${title}`))
    .addSeparatorComponents(new SeparatorBuilder());
  for (const block of blocks) container.addTextDisplayComponents(new TextDisplayBuilder().setContent(block));
  for (const row of rows) container.addActionRowComponents(row);
  const flags = ephemeral ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral : MessageFlags.IsComponentsV2;
  return { components: [container], flags };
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

function progress(total, thresholds) {
  const next = thresholds.find((t) => t.members > total);
  const reached = thresholds.filter((t) => t.members <= total).pop();
  return [
    `**Verified Network Members:** ${num(total)}`,
    `**Reached milestone:** ${reached ? num(reached.members) : 'None yet'}`,
    next ? `**Next milestone:** ${num(next.members)}\n**Progress:** ${num(total)} / ${num(next.members)}` : '**All milestones reached**',
  ].join('\n');
}

function ticketPanel() {
  return card('Network Verification', ['Verify the servers you own, co-own or manage.'], {
    rows: [row(button('net:open', 'Open ticket', ButtonStyle.Primary))],
  });
}

function opening(ownerId, staffRoleId, thresholds) {
  const milestones = thresholds.map((t) => `${num(t.members)}${t.role_id ? ` — <@&${t.role_id}>` : ''}`).join('\n') || 'None configured';
  return card('Network Verification', [
    `<@${ownerId}> · <@&${staffRoleId}>`,
    '1. Send the invite links of your servers here. Use links that never expire.\n2. Press **Done** below.\n3. Upload screenshots proving your role or ownership.\n4. Staff review your submission.',
    `**Network milestones**\n${milestones}`,
  ]);
}

function summary(ticket, servers, subs, total, thresholds) {
  const open = ticket.status === 'collecting';
  return card('Your Network', [
    `**Verified servers**\n${listing(verifiedLines(servers), 'No verified servers yet.')}`,
    progress(total, thresholds),
    `**Pending (not counted)**\n${listing(subs.map((s) => `${safe(s.name)} · ${countText(s.member_count)}`), 'Send an invite link to add a server.')}`,
  ], { rows: [row(button(`net:done:${ticket.id}`, open ? 'Done' : 'Submission locked', ButtonStyle.Primary, !open))] });
}

function proofRequest(ticket) {
  return card('Proof required', [
    'Upload screenshots showing your role or ownership in **each** submitted server, then press the button.',
  ], { rows: [row(button(`net:proof:${ticket.id}`, 'Send to staff', ButtonStyle.Primary))] });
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

function result(ticket, total, thresholds, staffRoleId) {
  const eligible = thresholds.filter((t) => t.members <= total);
  const withRole = thresholds.filter((t) => t.role_id);
  const rows = [];
  if (ticket.role_step && withRole.length) {
    rows.push(row(new StringSelectMenuBuilder().setCustomId(`net:role:${ticket.id}`).setPlaceholder('Staff: assign a network role')
      .addOptions(withRole.map((t) => ({ label: `${num(t.members)} milestone`, value: String(t.id), description: t.members <= total ? 'Eligible' : 'Exception (below threshold)' })))));
  }
  return card('Review complete', [
    `<@${ticket.owner_id}>`,
    progress(total, thresholds),
    `**Eligible milestones:** ${eligible.map((t) => num(t.members)).join(', ') || 'None'}`,
    `-# <@&${staffRoleId}> decides roles. This ticket closes <t:${Math.floor(ticket.close_at / 1000)}:R>.`,
  ], { rows });
}

module.exports = {
  card, row, button, ticketPanel, opening, summary, proofRequest, staffReview, console_, result, num, safe,
};
