'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');
const { drawQuote, WIDTH, HEIGHT } = require('./draw');

// Every font dropped into assets/fonts is registered, so more scripts can be added.
const FONT_DIR = path.join(__dirname, '../../../assets/fonts');
for (const file of fs.readdirSync(FONT_DIR)) {
  if (/\.(ttf|otf|ttc)$/i.test(file)) GlobalFonts.registerFromPath(path.join(FONT_DIR, file));
}

async function loadAvatar(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return null;
    return await loadImage(Buffer.from(await response.arrayBuffer()));
  } catch {
    return null;
  }
}

async function renderQuote({ text, name, handle, avatarUrl }) {
  const canvas = createCanvas(WIDTH, HEIGHT);
  drawQuote(canvas.getContext('2d'), { text, name, handle, avatar: await loadAvatar(avatarUrl) });
  return canvas.encode('png');
}

module.exports = { renderQuote };
