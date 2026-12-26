'use strict';

const { REST, Routes } = require('discord.js');
const { loadEnvFile, readConfig } = require('../src/config/env');
const commands = require('../src/commands/definitions');

async function main() {
  loadEnvFile();
  const config = readConfig();
  await new REST().setToken(config.token).put(
    Routes.applicationGuildCommands(config.clientId, config.guildId),
    { body: commands },
  );
  console.log(`Registered ${commands.length} commands.`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
