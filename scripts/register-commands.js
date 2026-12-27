'use strict';

const { REST, Routes } = require('discord.js');
const { loadEnvFile, readConfig } = require('../src/config/env');
const commands = require('../src/commands/definitions');

const globalCommands = require('../src/commands/global');

async function main() {
  loadEnvFile();
  const config = readConfig();
  const rest = new REST().setToken(config.token);
  await rest.put(Routes.applicationGuildCommands(config.clientId, config.guildId), { body: commands });
  await rest.put(Routes.applicationCommands(config.clientId), { body: globalCommands });
  console.log(`Registered ${commands.length} server and ${globalCommands.length} global commands.`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
