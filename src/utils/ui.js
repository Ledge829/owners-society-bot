'use strict';

const {
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, MessageFlags,
} = require('discord.js');

const ACCENT = 0x0b0b0d;
const EMOJI = Object.freeze({
  logo: '<:Ocm:1563423570174935081>',
  warning: '<:Paragon:1558490879696830514>',
  forward: '<:Forward:1559211824434388992>',
  giveaway: '<:Giveaways:1572859966140715118>',
});

/** One Components V2 panel, so every module looks alike. */
function panel(title, body, { emoji = EMOJI.logo, ephemeral = false } = {}) {
  const container = new ContainerBuilder()
    .setAccentColor(ACCENT)
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${emoji} ${title}`))
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(body));

  const flags = ephemeral
    ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
    : MessageFlags.IsComponentsV2;
  return { components: [container], flags };
}

module.exports = { panel, EMOJI, ACCENT };
