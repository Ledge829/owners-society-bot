'use strict';

const http = require('node:http');
const { ActivityType, Client, Events, GatewayIntentBits, Partials } = require('discord.js');
const { loadEnvFile, readConfig } = require('./config/env');
const { openDatabase } = require('./database');
const { createServices } = require('./services/container');
const commandDefinitions = require('./commands/definitions');
const globalCommands = require('./commands/global');
const emojis = require('./utils/emojis');
const { renderQuote } = require('./modules/quote/render');
const { createInteractionHandler } = require('./events/interactionCreate');
const { createMessageHandler } = require('./events/messageCreate');

loadEnvFile();
const config = readConfig();
const db = openDatabase(config.databasePath);
const services = createServices(config, db, { render: renderQuote });
const { snipe, snipeEvents, tickets, checkInvites, giveaways, cards } = services;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessageReactions,
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.User, Partials.GuildMember],
  allowedMentions: { parse: [], repliedUser: false },
  // A custom status shows "state"; Discord requires "name" but does not display it.
  presence: {
    status: 'online',
    activities: [{ type: ActivityType.Custom, name: 'status', state: 'Operational at .gg/ownerssociety' }],
  },
});

const safely = (handler) => (...args) => Promise.resolve()
  .then(() => handler(...args))
  .catch((error) => console.error('Handler failed:', error));

const timers = [];
function every(ms, job) {
  const run = safely(job);
  run();
  timers.push(setInterval(run, ms));
}

client.once(Events.ClientReady, (ready) => {
  console.log(`Logged in as ${ready.user.tag}`);
  // Keeps slash commands current on every deploy, so no manual register step is needed.
  safely(async () => {
    await ready.application.commands.set(commandDefinitions, config.guildId);
    console.log(`Registered ${commandDefinitions.length} server commands.`);
  })();
  safely(async () => {
    await ready.application.commands.set(globalCommands);
    console.log(`Registered ${globalCommands.length} global commands.`);
  })();
  safely(async () => {
    await emojis.load(ready, config.guildId);
  })();
  // Retry icons that could not be downloaded at startup. Not every(): that would run now, alongside load().
  timers.push(setInterval(safely(() => emojis.uploadArt(ready)), 60 * 60_000));
  timers.push(setInterval(safely(() => emojis.upload(ready)), 60 * 60_000));
  every(30_000, () => tickets.closeDue(ready));
  every(10_000, () => giveaways.endDue(ready));
  safely(() => cards.adoptTitles(ready, config.guildId))();
  every(60 * 60_000, () => snipe.purge());
  every(60 * 60_000, () => checkInvites(ready));
});
client.on(Events.InteractionCreate, safely(createInteractionHandler(services)));
client.on(Events.MessageCreate, safely(createMessageHandler(services)));
client.on(Events.MessageDelete, safely(snipeEvents.onDelete));
client.on(Events.MessageBulkDelete, safely(snipeEvents.onBulkDelete));
client.on(Events.MessageUpdate, safely(snipeEvents.onUpdate));
client.on(Events.MessageReactionRemove, safely(snipeEvents.onReactionRemove));
client.on(Events.GuildMemberRemove, safely(tickets.onMemberRemove));
client.on(Events.Error, (error) => console.error('Client error:', error));

const health = config.port
  ? http.createServer((req, res) => {
    res.writeHead(client.isReady() ? 200 : 503).end(client.isReady() ? 'ok' : 'starting');
  }).listen(config.port)
  : null;

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} received, shutting down`);
  health?.close();
  timers.forEach(clearInterval);
  await client.destroy();
  db.close();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (error) => console.error('Unhandled rejection:', error));

client.login(config.token).catch((error) => {
  console.error('Login failed:', error.message);
  process.exit(1);
});
