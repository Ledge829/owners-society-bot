'use strict';

const {
  AttachmentBuilder, ContainerBuilder, TextDisplayBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder,
  MessageFlags,
} = require('discord.js');
const { panel } = require('../../utils/ui');
const brand = require('../../utils/brand');
const { quoteRequest, quoteHelp, MAX_QUOTE_LENGTH } = require('../../utils/quoteRequest');

const COOLDOWN_MS = 5000;
const readable = (text) => text.replace(/<a?:(\w+):\d+>/g, ':$1:').trim();

function createQuoteCommands({ automod, render }) {
  const last = new Map();

  return async function quoteCommand(message, args, prefix) {
    const request = quoteRequest(args, Boolean(message.reference?.messageId));
    const say = (body) => message.reply(panel('Quote', body));
    if (request.type === 'usage') return say(quoteHelp(prefix));
    if (request.type === 'tooLong') return say(`Quotes can be at most ${request.max} characters.`);

    let author = message.author;
    let member = message.member;
    let text = request.text;
    if (request.type === 'reply') {
      let source;
      try {
        source = await message.fetchReference();
      } catch {
        return say('I could not read that message. It may have been deleted.');
      }
      author = source.author;
      member = source.member;
      text = source.cleanContent;
      if (!text?.trim()) return say('That message has no text to quote.');
      if ([...text].length > MAX_QUOTE_LENGTH) text = `${[...text].slice(0, MAX_QUOTE_LENGTH - 1).join('')}…`;
    }

    const now = Date.now();
    if (now - (last.get(message.author.id) ?? 0) < COOLDOWN_MS) return say('Wait a few seconds before the next quote.');
    last.set(message.author.id, now);

    let image;
    try {
      image = await render({
        text: automod.censor(message.guildId, readable(text)),
        name: automod.censor(message.guildId, member?.displayName ?? author.displayName ?? author.username),
        handle: author.username,
        avatarUrl: (member ?? author).displayAvatarURL({ extension: 'png', size: 1024 }),
      });
    } catch (error) {
      console.error('Quote render failed:', error);
      return say('The image could not be generated. Try again later.');
    }

    const container = new ContainerBuilder()
      .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
        new MediaGalleryItemBuilder().setURL('attachment://quote.png'),
      ))
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# Get your own: \`${prefix}quote "your text"\``));
    const files = brand.decorate(container);
    return message.reply({
      components: [container],
      files: [new AttachmentBuilder(image, { name: 'quote.png' }), ...files],
      flags: MessageFlags.IsComponentsV2,
    });
  };
}

module.exports = { createQuoteCommands };
