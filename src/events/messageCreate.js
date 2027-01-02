'use strict';

const { parsePrefixCommand } = require('../services/prefixRouter');

function createMessageHandler({ config, guildConfig, snipeEvents, snipeCommands, tickets, quoteCommand, afk, cards, giveaways, games }) {
  return async function onMessage(message) {
    if (message.author.bot || message.system || message.guildId !== config.guildId) return;
    if (await snipeEvents.onCreate(message)) return; // removed by automod
    giveaways.count(message);

    const { prefix } = guildConfig.get(message.guildId);
    const command = parsePrefixCommand(message.content, prefix);
    // "+afk" works whatever the prefix is.
    const away = parsePrefixCommand(message.content, '+');
    if (command?.name === 'afk' || away?.name === 'afk') {
      await afk.prefixSet(message, command?.name === 'afk' ? command.args : away.args);
      return;
    }
    await afk.onMessage(message);
    if (command?.name === 'snipe' || command?.name === 's') await snipeCommands.command(message, command.args);
    else if (command?.name === 'quote') await quoteCommand(message, command.args, prefix);
    else if (games.isCommand(command?.name)) await games.prefix(message, command.name, command.args, prefix);
    else if (command?.name === 'close') await tickets.closeCommand(message);
    else if (!(command && await cards.prefix(message, command.name, command.args, prefix))) await tickets.onMessage(message);
  };
}

module.exports = { createMessageHandler };
