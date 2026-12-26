'use strict';

function createAudit(db) {
  const insert = db.prepare(
    'INSERT INTO audit_log (guild_id, actor_id, action, details, created_at) VALUES (?, ?, ?, ?, ?)',
  );
  return (guildId, actorId, action, details = {}) => {
    insert.run(guildId, actorId, action, JSON.stringify(details), Date.now());
  };
}

module.exports = { createAudit };
