'use strict';

const emojis = require('./emojis');
const {
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, MessageFlags,
} = require('discord.js');
const brand = require('./brand');

const EMOJI = Object.freeze({
  get logo() { return emojis.mark('Ocm'); },
  get warning() { return emojis.mark('Paragon'); },
  get forward() { return emojis.mark('Forward'); },
  giveaway: '<:Giveaways:1572859966140715118>',
});

/** One Components V2 panel, so every module looks alike. */
function panel(title, body, { emoji = EMOJI.logo, ephemeral = false } = {}) {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${emoji} ${title}`))
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(body));
  const files = brand.decorate(container);

  const flags = ephemeral
    ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
    : MessageFlags.IsComponentsV2;
  return { components: [container], files, attachments: [], flags };
}

module.exports = { panel, EMOJI };
