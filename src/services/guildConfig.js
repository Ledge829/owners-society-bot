'use strict';

const { transaction } = require('../database');
const { prefixError } = require('../utils/prefix');

function createGuildConfig(db, defaultPrefix) {
  const select = db.prepare('SELECT * FROM guild_config WHERE guild_id = ?');
  const ensure = db.prepare('INSERT OR IGNORE INTO guild_config (guild_id) VALUES (?)');
  const writePrefix = db.prepare('UPDATE guild_config SET prefix = ? WHERE guild_id = ?');
  const writeStaff = db.prepare('UPDATE guild_config SET staff_role_id = ? WHERE guild_id = ?');
  const audit = db.prepare(
    'INSERT INTO audit_log (guild_id, actor_id, action, details, created_at) VALUES (?, ?, ?, ?, ?)',
  );

  function get(guildId) {
    const row = select.get(guildId);
    return {
      prefix: row?.prefix ?? defaultPrefix,
      staffRoleId: row?.staff_role_id ?? null,
      censorSnipes: row ? row.censor_snipes === 1 : true,
      logChannelId: row?.log_channel_id ?? null,
      ticketCategoryId: row?.ticket_category_id ?? null,
      verifiedRoleId: row?.verified_role_id ?? null,
      networkEnabled: row ? row.network_enabled === 1 : true,
    };
  }

  function change(guildId, actorId, action, statement, value, before) {
    transaction(db, () => {
      ensure.run(guildId);
      statement.run(value, guildId);
      audit.run(guildId, actorId, action, JSON.stringify({ before, after: value }), Date.now());
    });
  }

  const writers = {
    censorSnipes: 'censor_snipes',
    logChannelId: 'log_channel_id',
    ticketCategoryId: 'ticket_category_id',
    verifiedRoleId: 'verified_role_id',
    networkEnabled: 'network_enabled',
  };

  return {
    get,
    set(guildId, key, value, actorId) {
      const column = writers[key];
      if (!column) throw new Error(`Unknown setting ${key}`);
      const statement = db.prepare(`UPDATE guild_config SET ${column} = ? WHERE guild_id = ?`);
      const stored = typeof value === 'boolean' ? Number(value) : value;
      change(guildId, actorId, `${key}.set`, statement, stored, get(guildId)[key]);
    },
    setPrefix(guildId, prefix, actorId) {
      const problem = prefixError(prefix);
      if (problem) throw new RangeError(problem);
      change(guildId, actorId, 'prefix.set', writePrefix, prefix, get(guildId).prefix);
    },
    setStaffRole(guildId, roleId, actorId) {
      change(guildId, actorId, 'staffRole.set', writeStaff, roleId, get(guildId).staffRoleId);
    },
  };
}

module.exports = { createGuildConfig };
