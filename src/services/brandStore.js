'use strict';

const COLUMNS = ['color', 'link', 'thumbnail', 'thumbnail_ext', 'line'];

function createBrandStore(db) {
  const read = db.prepare('SELECT * FROM brand WHERE guild_id = ?');
  let cache = new Map(); // read on every message, so keep it in memory

  return {
    get(guildId) {
      if (!cache.has(guildId)) cache.set(guildId, read.get(guildId));
      return cache.get(guildId);
    },
    set(guildId, changes) {
      db.prepare('INSERT OR IGNORE INTO brand (guild_id) VALUES (?)').run(guildId);
      for (const column of COLUMNS) {
        if (changes[column] !== undefined) db.prepare(`UPDATE brand SET ${column} = ? WHERE guild_id = ?`).run(changes[column], guildId);
      }
      cache = new Map();
    },
    reset(guildId) {
      db.prepare('DELETE FROM brand WHERE guild_id = ?').run(guildId);
      cache = new Map();
    },
  };
}

module.exports = { createBrandStore };
