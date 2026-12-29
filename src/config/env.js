'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { prefixError } = require('../utils/prefix');

const REQUIRED = ['BOT_TOKEN', 'CLIENT_ID', 'GUILD_ID', 'DEVELOPER_ID'];

function loadEnvFile(file = path.resolve('.env')) {
  if (fs.existsSync(file)) process.loadEnvFile(file);
}

function readConfig(env = process.env) {
  const missing = REQUIRED.filter((key) => !env[key]);
  if (missing.length) throw new Error(`Missing environment variables: ${missing.join(', ')}`);

  const defaultPrefix = env.DEFAULT_PREFIX || ',';
  const problem = prefixError(defaultPrefix);
  if (problem) throw new Error(`DEFAULT_PREFIX is invalid. ${problem}`);

  const databasePath = path.resolve(env.DATABASE_PATH || './data/bot.db');

  // Refuse to start on Railway if the database would be wiped on redeploy.
  if (env.RAILWAY_ENVIRONMENT) {
    const mount = env.RAILWAY_VOLUME_MOUNT_PATH;
    const relative = mount ? path.relative(mount, databasePath) : null;
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
      throw new Error('DATABASE_PATH must be inside an attached Railway Volume.');
    }
  }

  return Object.freeze({
    token: env.BOT_TOKEN,
    clientId: env.CLIENT_ID,
    guildId: env.GUILD_ID,
    developerId: env.DEVELOPER_ID,
    ownerId: env.OWNER_ID || null,
    defaultPrefix,
    databasePath,
    moralisKey: env.MORALIS_API_KEY || null,
    port: env.PORT ? Number(env.PORT) : null,
  });
}

module.exports = { loadEnvFile, readConfig };
