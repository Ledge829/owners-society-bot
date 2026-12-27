'use strict';

const { SlashCommandBuilder, InteractionContextType, ApplicationIntegrationType } = require('discord.js');

// Usable in servers, DMs and group DMs, including by people who added the bot to their own account.
const base = (name, description) => new SlashCommandBuilder()
  .setName(name).setDescription(description)
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
  .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel);

module.exports = [
  base('setaddy', 'Add or remove your crypto wallets'),
  base('mybal', 'See your wallet balances'),
  base('addy', 'Share one of your saved addresses')
    .addStringOption((o) => o.setName('wallet').setDescription('Which wallet').setRequired(true).setAutocomplete(true)),
  base('user', 'Look up members')
    .addSubcommand((s) => s.setName('servers').setDescription('See a verified network')
      .addUserOption((o) => o.setName('user').setDescription('Leave empty to see your own'))),
  base('afk', 'Set yourself as away')
    .addStringOption((o) => o.setName('reason').setDescription('Why you are away').setMaxLength(200)),
].map((command) => command.toJSON());
