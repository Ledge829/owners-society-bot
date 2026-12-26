'use strict';

const MAX_WORD = 60;
const MAX_WORDS = 500;

const normalize = (text) => text.normalize('NFKC').toLowerCase();
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whole-word, case-insensitive matcher. */
function wordPattern(words) {
  if (!words.length) return null;
  const alternatives = [...words].sort((a, b) => b.length - a.length).map(escape).join('|');
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_])(?:${alternatives})(?![\\p{L}\\p{M}\\p{N}_])`, 'giu');
}

function createAutomod(db) {
  const list = db.prepare('SELECT word FROM blacklist WHERE guild_id = ? ORDER BY word');
  const add = db.prepare('INSERT OR IGNORE INTO blacklist (guild_id, word) VALUES (?, ?)');
  const remove = db.prepare('DELETE FROM blacklist WHERE guild_id = ? AND word = ?');
  const addBypass = db.prepare('INSERT OR IGNORE INTO bypasses (guild_id, kind, target_id) VALUES (?, ?, ?)');
  const removeBypass = db.prepare('DELETE FROM bypasses WHERE guild_id = ? AND kind = ? AND target_id = ?');
  const bypasses = db.prepare('SELECT kind, target_id FROM bypasses WHERE guild_id = ?');

  const words = (guildId) => list.all(guildId).map((row) => row.word);
  const split = (input) => [...new Set(input.split(',').map((w) => normalize(w).trim()).filter(Boolean))];

  return {
    words,
    /** Comma-separated input. Returns how many entries changed. */
    addWords(guildId, input) {
      const fresh = split(input).filter((w) => w.length <= MAX_WORD);
      const room = MAX_WORDS - words(guildId).length;
      return fresh.slice(0, Math.max(room, 0)).reduce((n, w) => n + Number(add.run(guildId, w).changes), 0);
    },
    removeWords(guildId, input) {
      return split(input).reduce((n, w) => n + Number(remove.run(guildId, w).changes), 0);
    },
    addBypass: (guildId, kind, id) => Number(addBypass.run(guildId, kind, id).changes),
    removeBypass: (guildId, kind, id) => Number(removeBypass.run(guildId, kind, id).changes),
    bypasses: (guildId) => bypasses.all(guildId),
    isBypassed(guildId, userId, roleIds) {
      const roles = new Set(roleIds);
      return bypasses.all(guildId).some((b) => (b.kind === 'user' ? b.target_id === userId : roles.has(b.target_id)));
    },
    matches(guildId, content) {
      const pattern = wordPattern(words(guildId));
      return Boolean(pattern && pattern.test(content.normalize('NFKC')));
    },
    censor(guildId, content) {
      const pattern = wordPattern(words(guildId));
      return pattern ? content.normalize('NFKC').replace(pattern, '***') : content;
    },
  };
}

module.exports = { createAutomod, wordPattern };
