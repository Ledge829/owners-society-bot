'use strict';

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_RESULTS = 10;

function createSnipeStore(db) {
  const save = db.prepare(`INSERT OR REPLACE INTO messages VALUES (
    :message_id, :guild_id, :channel_id, :author_id, :author_name, :author_avatar,
    :content, :attachments, :embeds, :reply_to_message_id, :reply_to_author_id, :created_at)`);
  const find = db.prepare('SELECT * FROM messages WHERE message_id = ?');
  const drop = db.prepare('DELETE FROM messages WHERE message_id = ?');
  const insert = db.prepare(`INSERT INTO message_events (
    type, message_id, guild_id, channel_id, author_id, author_name, author_avatar,
    content, new_content, attachments, embeds, reply_to_author_id, actor_id, emoji, created_at)
    VALUES (:type, :message_id, :guild_id, :channel_id, :author_id, :author_name, :author_avatar,
    :content, :new_content, :attachments, :embeds, :reply_to_author_id, :actor_id, :emoji, :created_at)`);
  const nth = db.prepare('SELECT * FROM message_events WHERE channel_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?');
  const count = db.prepare('SELECT COUNT(*) AS n FROM message_events WHERE channel_id = ?');

  function record(type, row, extra = {}) {
    insert.run({
      type,
      message_id: row.message_id,
      guild_id: row.guild_id,
      channel_id: row.channel_id,
      author_id: row.author_id,
      author_name: row.author_name,
      author_avatar: row.author_avatar,
      content: row.content,
      new_content: extra.newContent ?? null,
      attachments: row.attachments,
      embeds: row.embeds,
      reply_to_author_id: row.reply_to_author_id,
      actor_id: extra.actorId ?? null,
      emoji: extra.emoji ?? null,
      created_at: extra.at ?? Date.now(),
    });
  }

  return {
    save: (row) => save.run(row),
    find: (messageId) => find.get(messageId),
    drop: (messageId) => drop.run(messageId),
    record,
    /** position 1 is the newest event in the channel. */
    nth: (channelId, position) => nth.get(channelId, position - 1),
    available: (channelId) => Math.min(count.get(channelId).n, MAX_RESULTS),
    purge(now = Date.now()) {
      db.prepare('DELETE FROM messages WHERE created_at < ?').run(now - RETENTION_MS);
      db.prepare('DELETE FROM message_events WHERE created_at < ?').run(now - RETENTION_MS);
    },
  };
}

/** "" -> 1, "3" -> 3; null when out of range. */
function parsePosition(args) {
  if (!args) return 1;
  if (!/^\d{1,2}$/.test(args)) return null;
  const n = Number(args);
  return n >= 1 && n <= MAX_RESULTS ? n : null;
}

/**
 * Picks the audit entry that explains a deletion, or null (shown as unknown).
 * Each entry explains one deletion at most.
 */
function pickDeleter(entries, { authorId, channelId, now }, used) {
  const hit = entries.find((e) => e.targetId === authorId && e.channelId === channelId
    && now - e.createdAt >= -5000 && now - e.createdAt < 10000 && !used.has(e.id));
  if (!hit) return null;
  used.add(hit.id);
  if (used.size > 200) used.delete(used.values().next().value);
  return hit.executorId;
}

module.exports = { createSnipeStore, parsePosition, pickDeleter, RETENTION_MS, MAX_RESULTS };
