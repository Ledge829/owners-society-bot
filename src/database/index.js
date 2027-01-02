'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// Append new entries for later modules. Never edit a released one.
const MIGRATIONS = [
  `CREATE TABLE guild_config (
     guild_id      TEXT PRIMARY KEY,
     prefix        TEXT,
     staff_role_id TEXT
   );
   CREATE TABLE audit_log (
     id         INTEGER PRIMARY KEY,
     guild_id   TEXT NOT NULL,
     actor_id   TEXT NOT NULL,
     action     TEXT NOT NULL,
     details    TEXT NOT NULL,
     created_at INTEGER NOT NULL
   );
   CREATE INDEX audit_log_guild_time ON audit_log (guild_id, created_at);`,

  `ALTER TABLE guild_config ADD COLUMN censor_snipes INTEGER NOT NULL DEFAULT 1;
   ALTER TABLE guild_config ADD COLUMN log_channel_id TEXT;
   ALTER TABLE guild_config ADD COLUMN ticket_category_id TEXT;
   ALTER TABLE guild_config ADD COLUMN thresholds_seeded INTEGER NOT NULL DEFAULT 0;

   CREATE TABLE blacklist (guild_id TEXT NOT NULL, word TEXT NOT NULL, PRIMARY KEY (guild_id, word));
   CREATE TABLE bypasses (
     guild_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('user','role')), target_id TEXT NOT NULL,
     PRIMARY KEY (guild_id, kind, target_id));

   CREATE TABLE messages (
     message_id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
     author_id TEXT NOT NULL, author_name TEXT NOT NULL, author_avatar TEXT,
     content TEXT NOT NULL, attachments TEXT NOT NULL, embeds TEXT NOT NULL,
     reply_to_message_id TEXT, reply_to_author_id TEXT, created_at INTEGER NOT NULL);
   CREATE INDEX messages_age ON messages (created_at);

   CREATE TABLE message_events (
     id INTEGER PRIMARY KEY, type TEXT NOT NULL, message_id TEXT NOT NULL,
     guild_id TEXT NOT NULL, channel_id TEXT NOT NULL,
     author_id TEXT NOT NULL, author_name TEXT NOT NULL, author_avatar TEXT,
     content TEXT NOT NULL, new_content TEXT, attachments TEXT NOT NULL, embeds TEXT NOT NULL,
     reply_to_author_id TEXT, actor_id TEXT, emoji TEXT, created_at INTEGER NOT NULL);
   CREATE INDEX events_channel ON message_events (channel_id, id);
   CREATE INDEX events_age ON message_events (created_at);

   CREATE TABLE thresholds (
     id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, members INTEGER NOT NULL, role_id TEXT,
     UNIQUE (guild_id, members));

   CREATE TABLE tickets (
     id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, owner_id TEXT NOT NULL, channel_id TEXT UNIQUE,
     status TEXT NOT NULL CHECK (status IN ('opening','collecting','proof','review','processed','closed')),
     summary_message_id TEXT, proof_links TEXT NOT NULL DEFAULT '[]',
     role_step INTEGER NOT NULL DEFAULT 0, close_at INTEGER, created_at INTEGER NOT NULL, closed_at INTEGER);
   CREATE UNIQUE INDEX one_open_ticket ON tickets (guild_id, owner_id) WHERE status <> 'closed';

   CREATE TABLE submissions (
     ticket_id INTEGER NOT NULL REFERENCES tickets(id), server_id TEXT NOT NULL, name TEXT NOT NULL,
     invite_code TEXT NOT NULL, member_count INTEGER,
     status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected')),
     PRIMARY KEY (ticket_id, server_id));

   CREATE TABLE servers (
     guild_id TEXT NOT NULL, owner_id TEXT NOT NULL, server_id TEXT NOT NULL, name TEXT NOT NULL,
     invite_code TEXT NOT NULL, member_count INTEGER NOT NULL,
     status TEXT NOT NULL CHECK (status IN ('verified','removed')),
     invalid INTEGER NOT NULL DEFAULT 0, dm_pending INTEGER NOT NULL DEFAULT 0,
     verified_by TEXT NOT NULL, verified_at INTEGER NOT NULL, checked_at INTEGER NOT NULL,
     PRIMARY KEY (guild_id, owner_id, server_id));
   CREATE INDEX servers_check ON servers (status, invalid, checked_at);`,

  'ALTER TABLE guild_config ADD COLUMN verified_role_id TEXT;',

  `ALTER TABLE guild_config ADD COLUMN network_enabled INTEGER NOT NULL DEFAULT 1;
   CREATE TABLE afk (user_id TEXT PRIMARY KEY, reason TEXT NOT NULL, since INTEGER NOT NULL);
   CREATE TABLE wallets (
     id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, asset TEXT NOT NULL, network TEXT NOT NULL,
     address TEXT NOT NULL, label TEXT, created_at INTEGER NOT NULL,
     UNIQUE (user_id, asset, network, address));`,

  `CREATE TABLE brand (guild_id TEXT PRIMARY KEY, color INTEGER, link TEXT, thumbnail BLOB, thumbnail_ext TEXT);
   CREATE TABLE panels (
     id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, data TEXT NOT NULL,
     created_by TEXT NOT NULL, created_at INTEGER NOT NULL);`,

  `CREATE TABLE guides (
     id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, tier TEXT NOT NULL, name TEXT NOT NULL, emoji TEXT NOT NULL,
     content TEXT, UNIQUE (guild_id, name));
   CREATE TABLE guide_settings (
     guild_id TEXT PRIMARY KEY, free_intro TEXT, premium_intro TEXT, premium_role_id TEXT, premium_channel_id TEXT);
   CREATE TABLE premium_members (
     guild_id TEXT NOT NULL, user_id TEXT NOT NULL, granted_by TEXT NOT NULL, granted_at INTEGER NOT NULL,
     PRIMARY KEY (guild_id, user_id));
   CREATE TABLE premium_tickets (
     guild_id TEXT NOT NULL, user_id TEXT NOT NULL, channel_id TEXT, opened_at INTEGER NOT NULL,
     PRIMARY KEY (guild_id, user_id));`,

  `ALTER TABLE guide_settings ADD COLUMN premium_tickets INTEGER NOT NULL DEFAULT 0;`,

  `CREATE TABLE votes (
     guild_id TEXT NOT NULL, target_id TEXT NOT NULL, voter_id TEXT NOT NULL, value INTEGER NOT NULL,
     created_at INTEGER NOT NULL, PRIMARY KEY (guild_id, target_id, voter_id));
   CREATE TABLE titles (id INTEGER PRIMARY KEY, guild_id TEXT NOT NULL, name TEXT NOT NULL, UNIQUE (guild_id, name));
   CREATE TABLE user_titles (
     guild_id TEXT NOT NULL, user_id TEXT NOT NULL, title_id INTEGER NOT NULL, given_by TEXT NOT NULL,
     given_at INTEGER NOT NULL, PRIMARY KEY (guild_id, user_id, title_id));
   CREATE TABLE scams (
     id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, user_id TEXT NOT NULL, username TEXT NOT NULL,
     details TEXT NOT NULL, amount TEXT, proof TEXT NOT NULL, added_by TEXT NOT NULL, created_at INTEGER NOT NULL);
   CREATE INDEX scams_user ON scams (guild_id, user_id);`,

  `ALTER TABLE brand ADD COLUMN line TEXT;`,

  `CREATE TABLE message_counts (
     guild_id TEXT NOT NULL, user_id TEXT NOT NULL, count INTEGER NOT NULL, last_at INTEGER NOT NULL,
     PRIMARY KEY (guild_id, user_id));
   CREATE TABLE giveaways (
     id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, channel_id TEXT NOT NULL, message_id TEXT,
     kind TEXT NOT NULL, prize TEXT NOT NULL, winners INTEGER NOT NULL, ends_at INTEGER, min_messages INTEGER,
     role_id TEXT, host_id TEXT NOT NULL, created_at INTEGER NOT NULL, ended_at INTEGER, winner_ids TEXT);
   CREATE TABLE giveaway_entries (
     giveaway_id INTEGER NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY (giveaway_id, user_id));`,

  `CREATE TABLE giveaway_settings (guild_id TEXT PRIMARY KEY, host_role_id TEXT NOT NULL);`,

  `CREATE TABLE vouches (
     guild_id TEXT NOT NULL, target_id TEXT NOT NULL, voucher_id TEXT NOT NULL, by_owner INTEGER NOT NULL,
     created_at INTEGER NOT NULL, PRIMARY KEY (guild_id, target_id, voucher_id));`,

  `CREATE TABLE games (
     id INTEGER PRIMARY KEY AUTOINCREMENT, guild_id TEXT NOT NULL, kind TEXT NOT NULL, first_id TEXT NOT NULL,
     second_id TEXT NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL);`,
];

function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function openDatabase(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

  const { user_version: current } = db.prepare('PRAGMA user_version').get();
  for (let version = current; version < MIGRATIONS.length; version += 1) {
    transaction(db, () => {
      db.exec(MIGRATIONS[version]);
      db.exec(`PRAGMA user_version = ${version + 1}`);
    });
  }
  return db;
}

module.exports = { openDatabase, transaction };
