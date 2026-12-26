'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readConfig } = require('../src/config/env');
const { openDatabase, transaction } = require('../src/database');
const { createGuildConfig } = require('../src/services/guildConfig');
const { createPermissions } = require('../src/services/permissions');
const { parsePrefixCommand } = require('../src/services/prefixRouter');
const { quoteRequest, quoteHelp } = require('../src/utils/quoteRequest');
const { prefixError } = require('../src/utils/prefix');

const env = { BOT_TOKEN: 't', CLIENT_ID: 'c', GUILD_ID: 'g', DEVELOPER_ID: 'dev' };
const tempFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'osb-')), 'bot.db');

test('config: defaults, missing values, Railway volume guard', () => {
  assert.equal(readConfig(env).defaultPrefix, ',');
  assert.throws(() => readConfig({}), /BOT_TOKEN/);
  const railway = { ...env, RAILWAY_ENVIRONMENT: 'production', DATABASE_PATH: '/data/bot.db' };
  assert.throws(() => readConfig(railway), /Volume/);
  assert.throws(() => readConfig({ ...railway, RAILWAY_VOLUME_MOUNT_PATH: '/other' }), /Volume/);
  assert.equal(readConfig({ ...railway, RAILWAY_VOLUME_MOUNT_PATH: '/data' }).databasePath, '/data/bot.db');
});

test('prefix validation', () => {
  assert.equal(prefixError(','), null);
  for (const bad of ['', 'a b', '/', '@x', 'toolong', '`']) assert.ok(prefixError(bad), bad);
});

test('settings survive reopening the database and are audited', () => {
  const file = tempFile();
  let db = openDatabase(file);
  let settings = createGuildConfig(db, ',');
  settings.setPrefix('g', '!', 'owner');
  settings.setStaffRole('g', 'staff', 'owner');
  assert.throws(() => settings.setPrefix('g', 'a b', 'owner'), RangeError);
  db.close();

  db = openDatabase(file);
  settings = createGuildConfig(db, ',');
  assert.equal(settings.get('g').prefix, '!');
  assert.equal(settings.get('g').staffRoleId, 'staff');
  assert.equal(settings.get('other').prefix, ',');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n, 2);
  db.close();
});

test('failed transaction rolls back', () => {
  const db = openDatabase(tempFile());
  assert.throws(() => transaction(db, () => {
    db.exec("INSERT INTO guild_config (guild_id) VALUES ('x')");
    throw new Error('boom');
  }), /boom/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guild_config').get().n, 0);
  db.close();
});

test('permissions', () => {
  const db = openDatabase(tempFile());
  const settings = createGuildConfig(db, ',');
  const permissions = createPermissions({ developerId: 'dev', ownerId: null }, settings);
  const guild = { id: 'g', ownerId: 'boss' };
  const member = { roles: { cache: new Set(['staff']) } };
  assert.ok(permissions.isOwner(guild, 'boss'));
  assert.ok(!permissions.isOwner(guild, 'dev'));
  assert.ok(permissions.isAdmin(guild, 'dev'));
  assert.ok(!permissions.isStaff(guild, member));
  settings.setStaffRole('g', 'staff', 'boss');
  assert.ok(permissions.isStaff(guild, member));
  db.close();
});

test('prefix commands and quote requests', () => {
  assert.deepEqual(parsePrefixCommand(',Quote  "hi there"', ','), { name: 'quote', args: '"hi there"' });
  assert.equal(parsePrefixCommand('quote', ','), null);
  assert.equal(parsePrefixCommand(', quote', ','), null);
  assert.deepEqual(quoteRequest('"hi"', false), { type: 'own', text: 'hi' });
  assert.deepEqual(quoteRequest('\u201Chi\u201D', true), { type: 'own', text: 'hi' });
  assert.deepEqual(quoteRequest('hi', false), { type: 'own', text: 'hi' });
  assert.equal(quoteRequest('', true).type, 'reply');
  assert.equal(quoteRequest('', false).type, 'usage');
  assert.equal(quoteRequest('""', false).type, 'usage');
  assert.equal(quoteRequest('a'.repeat(301), false).type, 'tooLong');
  assert.match(quoteHelp(','), /,quote "your text"/);
});
