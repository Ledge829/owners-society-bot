'use strict';

// Uses only the standard Canvas 2D API, so it can be previewed in a browser.
const WIDTH = 1200;
const HEIGHT = 630;
const PHOTO = 630;
const TEXT_LEFT = 600;
const TEXT_WIDTH = 530;
const TEXT_HEIGHT = 360;
const FAMILY = '"DejaVu Sans", "Noto Color Emoji", sans-serif';

const graphemes = (text) => [...new Intl.Segmenter().segment(text)].map((s) => s.segment);

/** Word wrap that also breaks words wider than the line. */
function wrap(ctx, text, maxWidth) {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const joined = line ? `${line} ${word}` : word;
      if (ctx.measureText(joined).width <= maxWidth) { line = joined; continue; }
      if (line) lines.push(line);
      line = '';
      for (const char of graphemes(word)) {
        if (line && ctx.measureText(line + char).width > maxWidth) { lines.push(line); line = char; } else line += char;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

/** Largest font size at which the whole quote fits; truncates as a last resort. */
function fit(ctx, text) {
  for (let size = 58; size >= 22; size -= 2) {
    ctx.font = `bold ${size}px ${FAMILY}`;
    const lines = wrap(ctx, text, TEXT_WIDTH);
    if (lines.length * size * 1.3 <= TEXT_HEIGHT) return { size, lines };
  }
  ctx.font = `bold 22px ${FAMILY}`;
  const max = Math.floor(TEXT_HEIGHT / (22 * 1.3));
  const lines = wrap(ctx, text, TEXT_WIDTH).slice(0, max);
  lines[max - 1] = `${graphemes(lines[max - 1]).slice(0, -1).join('')}…`;
  return { size: 22, lines };
}

function oneLine(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const chars = graphemes(text);
  while (chars.length && ctx.measureText(`${chars.join('')}…`).width > maxWidth) chars.pop();
  return `${chars.join('')}…`;
}

function grayscale(ctx) {
  const image = ctx.getImageData(0, 0, PHOTO, HEIGHT);
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    const v = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
    data[i] = v; data[i + 1] = v; data[i + 2] = v;
  }
  ctx.putImageData(image, 0, 0);
}

function drawQuote(ctx, { text, name, handle, avatar }) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  if (avatar) {
    ctx.drawImage(avatar, 0, 0, PHOTO, HEIGHT);
    grayscale(ctx);
  } else {
    ctx.fillStyle = '#1b1b1e';
    ctx.fillRect(0, 0, PHOTO, HEIGHT);
    ctx.fillStyle = '#6a6a70';
    ctx.font = `bold 220px ${FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(graphemes(name)[0]?.toUpperCase() ?? '?', PHOTO / 2 - 60, HEIGHT / 2);
  }

  const fade = ctx.createLinearGradient(260, 0, PHOTO, 0);
  fade.addColorStop(0, 'rgba(0,0,0,0)');
  fade.addColorStop(1, 'rgba(0,0,0,1)');
  ctx.fillStyle = fade;
  ctx.fillRect(260, 0, PHOTO - 260 + 1, HEIGHT);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const { size, lines } = fit(ctx, text);
  const lineHeight = size * 1.3;
  let y = Math.round((HEIGHT - lines.length * lineHeight - 110) / 2);

  ctx.font = `bold ${size}px ${FAMILY}`;
  ctx.fillStyle = '#fff';
  for (const line of lines) { ctx.fillText(line, TEXT_LEFT, y); y += lineHeight; }

  ctx.fillStyle = '#fff';
  ctx.fillRect(TEXT_LEFT, y + 22, 4, 62);
  ctx.font = `bold 28px ${FAMILY}`;
  ctx.fillText(oneLine(ctx, name, TEXT_WIDTH - 24), TEXT_LEFT + 24, y + 22);
  ctx.font = `22px ${FAMILY}`;
  ctx.fillStyle = '#8b8b92';
  ctx.fillText(oneLine(ctx, `@${handle}`, TEXT_WIDTH - 24), TEXT_LEFT + 24, y + 60);

  ctx.textAlign = 'right';
  ctx.font = `bold 18px ${FAMILY}`;
  ctx.fillStyle = '#5c5c63';
  ctx.fillText('OWNERS SOCIETY', WIDTH - 36, HEIGHT - 48);
}

if (typeof module !== 'undefined') module.exports = { drawQuote, wrap, fit, WIDTH, HEIGHT };
