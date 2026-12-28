'use strict';

const { SlashCommandBuilder, InteractionContextType, ApplicationIntegrationType } = require('discord.js');

// Usable in servers, DMs and group DMs, including by people who added the bot to their own account.
const { NETWORKS } = require('../modules/wallet/chains');

const networkChoices = Object.entries(NETWORKS).filter(([key]) => key !== 'custom')
  .map(([value, { name }]) => ({ name, value }));

const base = (name, description) => new SlashCommandBuilder()
  .setName(name).setDescription(description)
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
  .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel);

module.exports = [
  base('setaddy', 'Add or remove your crypto wallets'),
  base('mybal', 'See your wallet balances'),
  base('addy', 'Share one of your saved addresses')
    .addStringOption((o) => o.setName('wallet').setDescription('Which wallet').setRequired(true).setAutocomplete(true)),
  base('bal', 'Check the balance of any public address')
    .addStringOption((o) => o.setName('address').setDescription('Public wallet address').setRequired(true).setMaxLength(300))
    .addStringOption((o) => o.setName('network').setDescription('Needed for BSC, Base and other 0x chains')
      .addChoices(...networkChoices))
    .addStringOption((o) => o.setName('coin').setDescription('Default: the network coin')
      .addChoices({ name: 'USDT', value: 'USDT' }, { name: 'USDC', value: 'USDC' })),
  base('user', 'Look up members')
    .addSubcommand((s) => s.setName('servers').setDescription('See a verified network')
      .addUserOption((o) => o.setName('user').setDescription('Leave empty to see your own'))),
  base('afk', 'Set yourself as away')
    .addStringOption((o) => o.setName('reason').setDescription('Why you are away').setMaxLength(200)),
  base('calc', 'Calculator')
    .addStringOption((o) => o.setName('sum').setDescription('e.g. (20+5)*4 or 200*15%').setRequired(true).setMaxLength(200)),
  base('avatar', "See someone's profile picture")
    .addUserOption((o) => o.setName('user').setDescription('Leave empty for yours')),
  base('banner', "See someone's banner")
    .addUserOption((o) => o.setName('user').setDescription('Leave empty for yours')),
  base('userinfo', 'Account ID and age')
    .addUserOption((o) => o.setName('user').setDescription('Leave empty for yours')),
  base('timestamp', 'Make a Discord time that shows in everyone\'s timezone')
    .addStringOption((o) => o.setName('in').setDescription('From now, e.g. 30m, 2h30m, 3d')),
  base('ping', 'Check the bot is responding'),
].map((command) => command.toJSON());
