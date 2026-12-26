'use strict';

const { PermissionFlagsBits } = require('discord.js');
const { panel } = require('../../utils/ui');
const { parsePosition, MAX_RESULTS } = require('./service');
const { snipeView } = require('./view');

/** Anyone who can send messages in the channel may snipe it. */
function canSend(channel, member) {
  const send = channel.isThread() ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages;
  return Boolean(channel.permissionsFor(member)?.has([PermissionFlagsBits.ViewChannel, send]));
}

function createSnipeCommands({ automod, snipe, guildConfig }) {
  const censorFor = (guildId) => (guildConfig.get(guildId).censorSnipes
    ? (text) => automod.censor(guildId, text)
    : (text) => text);

  function view(guildId, channelId, position) {
    const total = snipe.available(channelId);
    const event = position <= total ? snipe.nth(channelId, position) : null;
    return event ? snipeView(event, position, total, censorFor(guildId)) : null;
  }

  return {
    async command(message, args) {
      if (!canSend(message.channel, message.member)) return;
      const position = parsePosition(args);
      if (position === null) {
        await message.reply(panel('Snipe', `Use a number from 1 to ${MAX_RESULTS}.`));
        return;
      }
      await message.reply(view(message.guildId, message.channelId, position)
        ?? panel('Snipe', 'Nothing to snipe at that position.'));
    },
    async button(interaction, [position]) {
      if (!canSend(interaction.channel, interaction.member)) return;
      const next = view(interaction.guildId, interaction.channelId, Number(position));
      if (next) await interaction.update(next);
      else await interaction.reply(panel('Snipe', 'That entry has expired.', { ephemeral: true }));
    },
  };
}

module.exports = { createSnipeCommands, canSend };
