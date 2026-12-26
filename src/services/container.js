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
const { createInviteHealth } = require('../modules/network/health');

/** Builds every module once. The renderer is passed in so tests can replace it. */
function createServices(config, db, { render, pause }) {
  const guildConfig = createGuildConfig(db, config.defaultPrefix);
  const s = { config, db, guildConfig, permissions: createPermissions(config, guildConfig) };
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
  return s;
}

module.exports = { createServices };
