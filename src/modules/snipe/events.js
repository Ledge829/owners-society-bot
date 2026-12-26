'use strict';

const { AuditLogEvent } = require('discord.js');
const { pickDeleter } = require('./service');

const avatarOf = (user) => user.displayAvatarURL({ extension: 'png', size: 256 });

function toRow(message, store) {
  const replyId = message.reference?.messageId ?? null;
  const replyAuthor = replyId
    ? message.mentions?.repliedUser?.id ?? store.find(replyId)?.author_id ?? null
    : null;
  return {
    message_id: message.id,
    guild_id: message.guildId,
    channel_id: message.channelId,
    author_id: message.author.id,
    author_name: message.author.username,
    author_avatar: avatarOf(message.author),
    content: message.content ?? '',
    attachments: JSON.stringify([...message.attachments.values()].map((a) => ({ name: a.name, url: a.url }))),
    embeds: JSON.stringify(message.embeds.map((e) => ({ title: e.title, description: e.description }))),
    reply_to_message_id: replyId,
    reply_to_author_id: replyAuthor,
    created_at: message.createdTimestamp,
  };
}

/** Checks a message against the blacklist. Returns true if it was removed. */
function createModerator({ automod, snipe }, automodDeleting) {
  return async function moderate(message) {
    const roleIds = [...(message.member?.roles.cache.keys() ?? [])];
    if (automod.isBypassed(message.guildId, message.author.id, roleIds)) return false;
    if (!automod.matches(message.guildId, message.content ?? '')) return false;
    if (!message.deletable) {
      console.warn(`Automod: missing permission to delete in channel ${message.channelId}`);
      return false;
    }
    const row = toRow(message, snipe);
    automodDeleting.add(message.id); // set first: the delete event can beat the API reply
    try {
      await message.delete();
    } catch (error) {
      automodDeleting.delete(message.id);
      console.warn(`Automod: delete failed: ${error.message}`);
      return false;
    }
    snipe.record('automod', row, { actorId: message.client.user.id });
    snipe.drop(message.id);
    return true;
  };
}

function createSnipeEvents({ config, automod, snipe }) {
  const automodDeleting = new Set();
  const usedEntries = new Set();
  const moderate = createModerator({ automod, snipe }, automodDeleting);
  const ours = (message) => message.guildId === config.guildId;

  async function findDeleter(guild, row) {
    try {
      const logs = await guild.fetchAuditLogs({ type: AuditLogEvent.MessageDelete, limit: 6 });
      const entries = [...logs.entries.values()].map((e) => ({
        id: e.id,
        targetId: e.targetId,
        channelId: e.extra?.channel?.id,
        executorId: e.executorId,
        createdAt: e.createdTimestamp,
      }));
      return pickDeleter(entries, { authorId: row.author_id, channelId: row.channel_id, now: Date.now() }, usedEntries);
    } catch {
      return null; // no View Audit Log permission, or API error
    }
  }

  return {
    async onCreate(message) {
      if (!ours(message) || message.author.bot || message.system) return false;
      if (await moderate(message)) return true;
      snipe.save(toRow(message, snipe));
      return false;
    },
    async onDelete(message) {
      if (!ours(message)) return;
      if (automodDeleting.delete(message.id)) return;
      const row = snipe.find(message.id);
      if (!row) return;
      snipe.drop(message.id);
      const actorId = await findDeleter(message.guild, row);
      snipe.record('delete', row, { actorId });
    },
    async onBulkDelete(messages) {
      for (const message of [...messages.values()].sort((a, b) => a.createdTimestamp - b.createdTimestamp)) {
        const row = ours(message) && snipe.find(message.id);
        if (!row) continue;
        snipe.drop(message.id);
        snipe.record('bulk', row);
      }
    },
    async onUpdate(_old, updated) {
      if (!ours(updated)) return;
      const message = updated.partial ? await updated.fetch() : updated;
      if (message.author.bot) return;
      const row = snipe.find(message.id);
      if (!row) { await moderate(message); return; } // older than the history, still moderated
      if (row.content === message.content) return;
      snipe.record('edit', row, { newContent: message.content });
      if (!(await moderate(message))) snipe.save(toRow(message, snipe));
    },
    async onReactionRemove(reaction, user) {
      const row = ours(reaction.message) && snipe.find(reaction.message.id);
      if (!row || user.bot) return;
      // The actor here is whose reaction it was; Discord does not say who removed it.
      snipe.record('reaction', row, { actorId: user.id, emoji: reaction.emoji.toString() });
    },
  };
}

module.exports = { createSnipeEvents, toRow };
