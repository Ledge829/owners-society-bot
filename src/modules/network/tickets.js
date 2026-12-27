'use strict';

const { ChannelType, PermissionFlagsBits: P, ButtonStyle, OverwriteType, MessageFlags } = require('discord.js');
const views = require('./views');
const { MIN_MEMBERS } = require('./service');
const { extractCodes, lookupInvite } = require('./invites');
const { EMOJI } = require('../../utils/ui');

function createTickets({ config, network, guildConfig, permissions }) {
  const note = (title, body, extra = {}) => views.card(title, [body], extra);
  const whisper = (body) => note('Network', body, { ephemeral: true, emoji: EMOJI.warning });

  // Edits and updates cannot change whether a reply is ephemeral, so drop that flag.
  const edit = (payload) => ({ ...payload, flags: MessageFlags.IsComponentsV2 });

  const data = (t) => ({
    subs: network.submissions(t.id),
    servers: network.ownerServers(t.guild_id, t.owner_id),
    total: network.total(t.guild_id, t.owner_id),
    thresholds: network.thresholds(t.guild_id),
  });

  /** repost moves the list to the bottom of the chat; otherwise it is edited in place. */
  async function refreshSummary(channel, ticketId, { repost = false } = {}) {
    const t = network.ticket(ticketId);
    const d = data(t);
    // Built fresh per request: discord.js adds to the attachments list it is given.
    const payload = () => views.summary(t, d.servers, d.subs, d.total, d.thresholds);
    const old = t.summary_message_id
      ? await channel.messages.fetch(t.summary_message_id).catch(() => null)
      : null;
    if (old && !repost) {
      await old.edit(payload());
      return;
    }
    const sent = await channel.send(payload());
    network.setSummary(t.id, sent.id);
    await old?.delete().catch(() => {});
  }

  async function open(interaction) {
    const { guild, user, client } = interaction;
    const settings = guildConfig.get(guild.id);
    if (!settings.staffRoleId) return interaction.reply(whisper('The owner has not set the staff role yet.'));
    await interaction.deferReply({ flags: 64 });

    let existing = network.openTicket(guild.id, user.id);
    // A channel deleted by hand should not block a new ticket.
    if (existing?.channel_id && !(await guild.channels.fetch(existing.channel_id).catch(() => null))) {
      network.close(existing.id, 'system');
      existing = null;
    }
    const id = existing ? null : network.reserveTicket(guild.id, user.id);
    if (id === null) {
      return interaction.editReply(edit(whisper(existing?.channel_id ? `You already have a ticket: <#${existing.channel_id}>` : 'Your ticket is being created.')));
    }

    const member = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles];
    let channel;
    try {
      channel = await guild.channels.create({
        name: `network-${user.username}`.slice(0, 90),
        type: ChannelType.GuildText,
        parent: settings.ticketCategoryId ?? undefined,
        permissionOverwrites: [
          { id: guild.id, type: OverwriteType.Role, deny: [P.ViewChannel] },
          { id: user.id, type: OverwriteType.Member, allow: member },
          { id: settings.staffRoleId, type: OverwriteType.Role, allow: member },
          { id: client.user.id, type: OverwriteType.Member, allow: [...member, P.ManageChannels, P.ManageMessages] },
        ],
      });
      network.attachChannel(id, channel.id);
      const intro = await channel.send({
        ...views.opening(id, user.id, settings.staffRoleId, network.thresholds(guild.id), settings.verifiedRoleId, views.brandOf(guild)),
        allowedMentions: { users: [user.id], roles: [settings.staffRoleId] },
      });
      await intro.pin?.().catch(() => {});
      await refreshSummary(channel, id);
    } catch (error) {
      console.error('Ticket creation failed:', error);
      if (channel) network.close(id, 'system'); else network.discardTicket(id);
      return interaction.editReply(edit(whisper('I could not create the ticket. Check my Manage Channels permission.')));
    }
    return interaction.editReply(edit(note('Network', `Ticket created: <#${channel.id}>`)));
  }

  // One message at a time per ticket, so summaries never overwrite each other.
  const queues = new Map();
  function queued(ticketId, work) {
    const next = (queues.get(ticketId) ?? Promise.resolve()).then(work, work);
    queues.set(ticketId, next);
    next.finally(() => { if (queues.get(ticketId) === next) queues.delete(ticketId); }).catch(() => {});
    return next;
  }

  async function handleMessage(message, ticket) {
    if (ticket.status === 'proof') {
      const images = [...message.attachments.values()].filter((a) => a.contentType?.startsWith('image/'));
      if (images.length && network.addProof(ticket.id, message.url)) await message.react('✅').catch(() => {});
      return;
    }
    if (ticket.status !== 'collecting') return;
    const codes = extractCodes(message.content);
    if (!codes.length) return;

    const problems = [];
    let added = 0;
    for (const code of codes) {
      const found = await lookupInvite(message.client, code);
      if (!found.ok) {
        problems.push(found.reason === 'invalid' ? `\`${code}\` is invalid or expired.` : `I could not check \`${code}\`. Send it again in a minute.`);
        continue;
      }
      const status = network.addSubmission(ticket.id, { ...found, inviteCode: code });
      if (status === 'added') {
        added += 1;
        if (found.memberCount === null) problems.push(`${views.safe(found.name)}: member count unavailable, staff must check it.`);
      } else if (status === 'duplicate') problems.push(`${views.safe(found.name)} is already in this submission.`);
      else if (status === 'already-verified') problems.push(`${views.safe(found.name)} is already verified.`);
      else if (status === 'full') problems.push('This ticket has the maximum number of servers.');
      else if (status === 'locked') return;
    }
    if (added) await refreshSummary(message.channel, ticket.id, { repost: true });
    if (problems.length) await message.reply(note('Network', problems.join('\n'), { emoji: EMOJI.warning }));
  }

  /** Returns true when the message belongs to a ticket owner's submission. */
  async function onMessage(message) {
    const t = network.ticketByChannel(message.channelId);
    if (!t || message.author.id !== t.owner_id) return false;
    if (!guildConfig.get(t.guild_id).networkEnabled) return false;
    await queued(t.id, () => handleMessage(message, network.ticket(t.id)));
    return true;
  }

  /** Locks the channel. Network records are kept. */
  async function close(channel, ticket, actorId) {
    if (!network.close(ticket.id, actorId)) return false;
    if (!channel) return true;
    await channel.send(note('Ticket closed', 'Verified network records are kept.')).catch(() => {});
    await channel.permissionOverwrites.edit(ticket.owner_id, { ViewChannel: false, SendMessages: false }, { type: OverwriteType.Member })
      .catch((error) => console.warn(`Could not lock ticket ${ticket.id}: ${error.message}`));
    await channel.setName(`closed-${ticket.id}`).catch(() => {});
    return true;
  }

  async function closeCommand(message) {
    const t = network.ticketByChannel(message.channelId);
    if (!t) return;
    if (message.author.id !== t.owner_id && !permissions.isStaff(message.guild, message.member)) return;
    if (!(await close(message.channel, t, message.author.id))) {
      await message.reply(note('Network', 'This ticket is already closed.'));
    }
  }

  // ---- buttons and menus: every one re-checks permission and database state ----
  async function assignRole(interaction, t, thresholdId, exceptionConfirmed) {
    const { guild, user } = interaction;
    const threshold = thresholdId === 'verified'
      ? { id: 'verified', members: MIN_MEMBERS, role_id: guildConfig.get(guild.id).verifiedRoleId }
      : network.thresholds(guild.id).find((x) => x.id === Number(thresholdId));
    if (!threshold?.role_id) return interaction.reply(whisper('That milestone has no role.'));
    const total = network.total(guild.id, t.owner_id);
    const exception = total < threshold.members;
    if (exception && !exceptionConfirmed) {
      return interaction.reply(views.card('Exception', [
        `The network total (${views.num(total)}) is below ${views.num(threshold.members)}. Grant anyway? This is logged.`,
      ], { ephemeral: true, emoji: EMOJI.warning, rows: [views.row(views.button(`net:exc:${t.id}:${threshold.id}`, 'Grant as exception', ButtonStyle.Danger))] }));
    }
    await interaction.deferReply({ flags: 64 });
    const role = await guild.roles.fetch(threshold.role_id).catch(() => null);
    const member = await guild.members.fetch(t.owner_id).catch(() => null);
    if (!member) return interaction.editReply(edit(whisper('That member has left the server.')));
    if (!role?.editable) return interaction.editReply(edit(whisper('I cannot assign that role. Move my role above it.')));
    await member.roles.add(role, `Network approval by ${user.id}`);
    network.audit(guild.id, user.id, exception ? 'role.exception' : 'role.assigned', {
      ticketId: t.id, ownerId: t.owner_id, roleId: role.id, total, threshold: threshold.members,
    });
    return interaction.editReply(edit(note('Role assigned', `<@&${role.id}> → <@${t.owner_id}>`)));
  }

  async function component(interaction, [action, id, a, b]) {
    if (action === 'open') return open(interaction);
    const t = network.ticket(Number(id));
    if (!t || t.channel_id !== interaction.channelId || t.status === 'closed') {
      return interaction.reply(whisper('This ticket is closed.'));
    }
    const { user, guild, member } = interaction;

    if (action === 'close' || action === 'confirmclose') {
      if (user.id !== t.owner_id && !permissions.isStaff(guild, member)) {
        return interaction.reply(whisper('Only the ticket owner or staff can close this.'));
      }
      if (action === 'close') {
        return interaction.reply(views.card('Close this ticket?', ['Unverified links are dropped. Verified servers are kept.'], {
          ephemeral: true, emoji: EMOJI.warning,
          rows: [views.row(views.button(`net:confirmclose:${t.id}`, 'Yes, close it', ButtonStyle.Danger))],
        }));
      }
      await interaction.update(edit(note('Closing', 'Closing this ticket.')));
      return close(interaction.channel, t, user.id);
    }

    if (['done', 'proof', 'remove', 'drop'].includes(action)) {
      if (user.id !== t.owner_id) return interaction.reply(whisper('Only the ticket owner can use this.'));
      if (action === 'remove' || action === 'drop') {
        if (t.status !== 'collecting') return interaction.reply(whisper('Your submission is locked.'));
        const pending = () => network.submissions(t.id).filter((s) => s.status === 'pending');
        if (action === 'remove') {
          return interaction.reply(pending().length ? views.removeMenu(t.id, pending()) : whisper('Nothing to remove.'));
        }
        const removed = network.removeSubmission(t.id, interaction.values[0]);
        await interaction.update(edit(note('Remove Server', removed ? 'Removed from your list.' : 'That server is no longer listed.')));
        return removed ? queued(t.id, () => refreshSummary(interaction.channel, t.id)) : undefined;
      }
      if (action === 'done') {
        const status = network.finishSubmitting(t.id);
        if (status !== 'ok') {
          const why = {
            empty: 'Send at least one invite link first.',
            below: `You need a combined total of at least ${views.num(MIN_MEMBERS)} members.`,
            locked: 'Your submission is already locked.',
          };
          return interaction.reply(whisper(why[status]));
        }
        await interaction.deferUpdate();
        await queued(t.id, () => refreshSummary(interaction.channel, t.id));
        return interaction.channel.send(views.proofRequest(t));
      }
      if (!network.sendToStaff(t.id)) return interaction.reply(whisper('Upload at least one screenshot first, or it was already sent.'));
      await interaction.deferUpdate();
      const { staffRoleId } = guildConfig.get(guild.id);
      const fresh = network.ticket(t.id);
      return interaction.channel.send({
        ...views.staffReview(fresh, staffRoleId, network.submissions(t.id), network.total(guild.id, t.owner_id)),
        allowedMentions: { roles: [staffRoleId] },
      });
    }

    if (!permissions.isStaff(guild, member)) return interaction.reply(whisper('Only staff can do that.'));
    if (action === 'role' || action === 'exc') {
      if (t.status !== 'processed' || !t.role_step) return interaction.reply(whisper('There is no role step for this ticket.'));
      return assignRole(interaction, t, action === 'role' ? interaction.values[0] : a, action === 'exc');
    }
    if (t.status !== 'review') return interaction.reply(whisper('This submission has already been processed.'));

    const consoleView = (options) => {
      const d = data(t);
      return views.console_(t, d.subs, d.servers, d.total, options);
    };
    if (action === 'review') return interaction.reply(consoleView());
    if (action === 'page') return interaction.update(edit(consoleView({ page: Number(a) })));
    if (action === 'sel') return interaction.update(edit(consoleView({ page: Number(a), selected: interaction.values[0] })));
    if (action === 'act') {
      const status = network.review(t.id, a, b, user.id);
      const messages = {
        ok: 'Saved.',
        locked: 'This submission has already been processed.',
        'no-count': 'No member count. Add it with /userservers add and the members option.',
        'not-verified': 'That server is not verified.',
        'not-submitted': 'That server was not submitted in this ticket.',
        'already-processed': 'That server was already processed.',
      };
      return interaction.update(edit(consoleView({ selected: b, note: messages[status] })));
    }
    if (action === 'finish') {
      if (!network.finishReview(t.id, user.id)) return interaction.reply(whisper('Already processed.'));
      await interaction.update(note('Review complete', 'Result posted in the ticket.'));
      const done = network.ticket(t.id);
      const d = data(done);
      return interaction.channel.send({
        ...views.result(done, d.total, d.thresholds, guildConfig.get(guild.id).staffRoleId, guildConfig.get(guild.id).verifiedRoleId),
        allowedMentions: { users: [done.owner_id] },
      });
    }
    return undefined;
  }

  // ---- background work: state lives in the database, so restarts are safe ----
  async function closeDue(client) {
    for (const t of network.dueTickets()) {
      const channel = await client.channels.fetch(t.channel_id).catch(() => null);
      await close(channel, t, 'system');
    }
  }

  async function onMemberRemove(member) {
    if (member.guild.id !== config.guildId) return;
    const t = network.openTicket(member.guild.id, member.id);
    if (!t) return;
    const channel = t.channel_id ? await member.client.channels.fetch(t.channel_id).catch(() => null) : null;
    await close(channel, t, 'system');
  }

  return { onMessage, component, closeCommand, closeDue, onMemberRemove };
}

module.exports = { createTickets };
