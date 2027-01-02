'use strict';

const { createGuildConfig } = require('./guildConfig');
const { createPermissions } = require('./permissions');
const { createAutomod } = require('../modules/automod/service');
const { createSnipeStore } = require('../modules/snipe/service');
const { createSnipeEvents } = require('../modules/snipe/events');
const { createSnipeCommands } = require('../modules/snipe/commands');
const { createQuoteCommands } = require('../modules/quote/commands');
const { createNetwork } = require('../modules/network/service');
const { createTickets } = require('../modules/network/tickets');
const { createWalletStore } = require('../modules/wallet/store');
const { createHistory } = require('../modules/wallet/history');
const { createBalances } = require('../modules/wallet/balances');
const { createWalletCommands } = require('../modules/wallet/commands');
const { createAfk } = require('../modules/afk');
const brand = require('../utils/brand');
const { createBrandStore } = require('./brandStore');
const { createGiveaways } = require('../modules/giveaway');
const { createGames } = require('../modules/games');
const { createCards } = require('../modules/card');
const { createTools } = require('../modules/tools');
const { createPremium } = require('../modules/premium');
const { createGuides } = require('../modules/guides');
const { createInviteHealth } = require('../modules/network/health');

/** Builds every module once. The renderer is passed in so tests can replace it. */
function createServices(config, db, { render, pause, fetchImpl }) {
  const guildConfig = createGuildConfig(db, config.defaultPrefix);
  const s = { config, db, guildConfig, permissions: createPermissions(config, guildConfig) };
  s.brandStore = createBrandStore(db);
  brand.configure(() => s.brandStore.get(config.guildId));
  s.automod = createAutomod(db);
  s.snipe = createSnipeStore(db);
  s.network = createNetwork(db);
  s.network.seedThresholds(config.guildId);
  s.network.discardStaleReservations();
  s.snipeEvents = createSnipeEvents(s);
  s.snipeCommands = createSnipeCommands(s);
  s.quoteCommand = createQuoteCommands({ automod: s.automod, render });
  s.tickets = createTickets(s);
  s.checkInvites = createInviteHealth({ network: s.network, guildConfig, pause });
  s.wallets = createWalletStore(db);
  s.walletCommands = createWalletCommands({ wallets: s.wallets, value: createBalances({ fetchImpl }), history: createHistory({ fetchImpl, moralisKey: config.moralisKey }) });
  s.afk = createAfk({ db, automod: s.automod, guildId: config.guildId });
  s.guides = createGuides(s);
  s.premium = createPremium(s);
  s.cards = createCards(s);
  s.giveaways = createGiveaways(s);
  s.games = createGames(s);
  s.tools = createTools();
  return s;
}

module.exports = { createServices };
