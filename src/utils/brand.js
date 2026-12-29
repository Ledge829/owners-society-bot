'use strict';

// One server, one look: every card gets the same colour, line, logo and link.
const fs = require('node:fs');
const path = require('node:path');
const {
  AttachmentBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, SeparatorBuilder, TextDisplayBuilder,
} = require('discord.js');
const { solidPng } = require('./png');
const emojis = require('./emojis');

const DEFAULT_COLOR = 0x3f3f46;

let read = () => null;
const DEFAULT_LINK = 'https://discord.gg/ownerssociety';
// The default line: a white band sliding across charcoal.
const ANIMATED = fs.readFileSync(path.join(__dirname, '..', '..', 'assets', 'line.gif'));
let solid = null;

/** read() returns { color, link, thumbnail, thumbnail_ext, line } or undefined. */
const configure = (reader) => { read = reader; };
const settings = () => read() ?? {};
const color = () => settings().color ?? DEFAULT_COLOR;

/** Appends the line and footer. Returns the files the message must carry. */
function decorate(container, accent = color()) {
  const link = settings().link ?? DEFAULT_LINK;
  let file = { name: 'line.gif', data: ANIMATED };
  if (settings().line === 'solid') {
    if (solid?.color !== accent) solid = { color: accent, data: solidPng(accent) };
    file = { name: 'line.png', data: solid.data };
  }
  container.setAccentColor(accent)
    .addSeparatorComponents(new SeparatorBuilder())
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL(`attachment://${file.name}`),
    ))
    .addSeparatorComponents(new SeparatorBuilder())
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${emojis.mark('Ocm')} **<${link}>**`));
  return [new AttachmentBuilder(file.data, { name: file.name })];
}

/** The configured thumbnail, or the fallback URL. */
function thumbnail(fallback) {
  const { thumbnail: data, thumbnail_ext: ext } = settings();
  if (!data) return { url: fallback ?? null, files: [] };
  const name = `thumb.${ext}`;
  return { url: `attachment://${name}`, files: [new AttachmentBuilder(Buffer.from(data), { name })] };
}

module.exports = { configure, settings, color, decorate, thumbnail, DEFAULT_COLOR };
