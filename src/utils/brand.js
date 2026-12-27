'use strict';

// One server, one look: every card gets the same colour, line, logo and link.
const {
  AttachmentBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, TextDisplayBuilder,
} = require('discord.js');
const { solidPng } = require('./png');

const DEFAULT_COLOR = 0x3f3f46;
const LOGO = '<:Ocm:1563423570174935081>';

let read = () => null;
let defaultLink = null;
let line = null;

/** read() returns { color, link, thumbnail, thumbnail_ext } or undefined. */
const configure = (reader) => { read = reader; };
const setDefaultLink = (link) => { defaultLink = link; };
const settings = () => read() ?? {};
const color = () => settings().color ?? DEFAULT_COLOR;

/** Appends the line and footer. Returns the files the message must carry. */
function decorate(container, accent = color()) {
  const link = settings().link ?? defaultLink;
  if (line?.color !== accent) line = { color: accent, data: solidPng(accent) };
  container.setAccentColor(accent)
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(
      new MediaGalleryItemBuilder().setURL('attachment://line.png'),
    ))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`${LOGO} ${link ?? '**Owners Society**'}`));
  return [new AttachmentBuilder(line.data, { name: 'line.png' })];
}

/** The configured thumbnail, or the fallback URL. */
function thumbnail(fallback) {
  const { thumbnail: data, thumbnail_ext: ext } = settings();
  if (!data) return { url: fallback ?? null, files: [] };
  const name = `thumb.${ext}`;
  return { url: `attachment://${name}`, files: [new AttachmentBuilder(Buffer.from(data), { name })] };
}

module.exports = { configure, setDefaultLink, settings, color, decorate, thumbnail, DEFAULT_COLOR };
