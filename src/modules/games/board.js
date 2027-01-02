'use strict';

// Draws a chess board as a PNG, with the pieces drawn from simple shapes (no fonts or images needed).
const zlib = require('node:zlib');

const CELL = 64;
const EDGE = 22;
const SIZE = CELL * 8 + EDGE * 2;
const SCALE = 3; // shapes are sampled at this many points per pixel

const circle = (x, y, r) => ({ x, y, r });
const base = [[22, 92], [78, 92], [78, 84], [70, 80], [30, 80], [22, 84]];
const SHAPES = {
  P: [base, [[36, 80], [43, 50], [57, 50], [64, 80]], [[35, 50], [65, 50], [65, 44], [35, 44]], circle(50, 33, 14)],
  R: [base, [[32, 80], [35, 40], [65, 40], [68, 80]],
    [[27, 42], [27, 16], [38, 16], [38, 26], [45, 26], [45, 16], [55, 16], [55, 26], [62, 26], [62, 16], [73, 16], [73, 42]]],
  N: [base, [[30, 80], [33, 62], [49, 47], [37, 50], [25, 57], [17, 50], [19, 43], [36, 27], [43, 20], [45, 7], [55, 18],
    [68, 25], [76, 41], [76, 62], [70, 80]]],
  B: [base, [[35, 80], [43, 62], [57, 62], [65, 80]], [[50, 18], [66, 40], [64, 55], [57, 64], [43, 64], [36, 55], [34, 40]],
    circle(50, 13, 7)],
  Q: [base, [[30, 80], [16, 28], [33, 53], [33, 18], [45, 50], [50, 14], [55, 50], [67, 18], [67, 53], [84, 28], [70, 80]],
    circle(16, 26, 6), circle(33, 17, 6), circle(50, 12, 6), circle(67, 17, 6), circle(84, 26, 6)],
  K: [base, [[31, 80], [18, 50], [22, 38], [34, 34], [46, 44], [46, 32], [54, 32], [54, 44], [66, 34], [78, 38], [82, 50], [69, 80]],
    [[46, 34], [46, 6], [54, 6], [54, 34]], [[38, 13], [62, 13], [62, 21], [38, 21]]],
};
// Details drawn in the outline colour.
const MARKS = {
  N: [circle(40, 34, 3.5)],
  B: [[[48, 30], [52, 30], [52, 50], [48, 50]], [[42, 37], [58, 37], [58, 41], [42, 41]]],
};

function inside(shape, x, y) {
  if (!Array.isArray(shape)) return (x - shape.x) ** 2 + (y - shape.y) ** 2 <= shape.r ** 2;
  let hit = false;
  for (let i = 0, j = shape.length - 1; i < shape.length; j = i, i += 1) {
    const [ax, ay] = shape[i];
    const [bx, by] = shape[j];
    if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}

const sprites = new Map();
/** One piece as CELL x CELL RGBA, cached. */
function sprite(piece) {
  if (sprites.has(piece)) return sprites.get(piece);
  const type = piece.toUpperCase();
  const white = piece === type;
  const fill = white ? [250, 250, 250] : [24, 24, 28];
  const line = white ? [20, 20, 24] : [235, 235, 240];
  const width = (white ? 2 : 1.3) * SCALE;
  const n = CELL * SCALE;
  const unit = 100 / n;
  const body = new Uint8Array(n * n);
  const mark = new Uint8Array(n * n);
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const [px, py] = [(x + 0.5) * unit, (y + 0.5) * unit];
      body[y * n + x] = SHAPES[type].some((s) => inside(s, px, py)) ? 1 : 0;
      mark[y * n + x] = (MARKS[type] ?? []).some((s) => inside(s, px, py)) ? 1 : 0;
    }
  }
  const reach = Math.ceil(width);
  const ring = [];
  for (let dy = -reach; dy <= reach; dy += 1) {
    for (let dx = -reach; dx <= reach; dx += 1) if (dx * dx + dy * dy <= width * width) ring.push([dx, dy]);
  }
  const near = (x, y) => ring.some(([dx, dy]) => body[(y + dy) * n + x + dx] === 1
    && x + dx >= 0 && x + dx < n);
  const out = new Uint8Array(CELL * CELL * 4);
  const sum = new Float64Array(CELL * CELL * 4);
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const at = y * n + x;
      const colour = body[at] ? (mark[at] ? line : fill) : near(x, y) ? line : null;
      if (!colour) continue;
      const p = (Math.floor(y / SCALE) * CELL + Math.floor(x / SCALE)) * 4;
      sum[p] += colour[0]; sum[p + 1] += colour[1]; sum[p + 2] += colour[2]; sum[p + 3] += 1;
    }
  }
  for (let p = 0; p < out.length; p += 4) {
    if (!sum[p + 3]) continue;
    for (let c = 0; c < 3; c += 1) out[p + c] = Math.round(sum[p + c] / sum[p + 3]);
    out[p + 3] = Math.round((sum[p + 3] / SCALE ** 2) * 255);
  }
  sprites.set(piece, out);
  return out;
}

// 5x7 letters and digits for the edge labels.
const GLYPHS = {
  a: '00000 00000 01110 00001 01111 10001 01111', b: '10000 10000 11110 10001 10001 10001 11110',
  c: '00000 00000 01110 10000 10000 10001 01110', d: '00001 00001 01111 10001 10001 10001 01111',
  e: '00000 00000 01110 10001 11111 10000 01110', f: '00110 01001 01000 11100 01000 01000 01000',
  g: '00000 01111 10001 10001 01111 00001 01110', h: '10000 10000 10110 11001 10001 10001 10001',
  1: '00100 01100 00100 00100 00100 00100 01110', 2: '01110 10001 00001 00010 00100 01000 11111',
  3: '11111 00010 00100 00010 00001 10001 01110', 4: '00010 00110 01010 10010 11111 00010 00010',
  5: '11111 10000 11110 00001 00001 10001 01110', 6: '00110 01000 10000 11110 10001 10001 01110',
  7: '11111 00001 00010 00100 01000 01000 01000', 8: '01110 10001 10001 01110 10001 10001 01110',
};

const LIGHT = [201, 201, 207];
const DARK = [112, 112, 124];
const TINT = { last: [214, 190, 90], selected: [80, 170, 230], check: [220, 70, 70], target: [80, 170, 230] };

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(zlib.crc32(body));
  return Buffer.concat([length, body, crc]);
}

/**
 * board: 64 characters from a1. flip puts black at the bottom.
 * marks: { last: [squares], selected, check, targets: [squares] }
 */
function boardPng(board, { flip = false, last = [], selected = -1, check = -1, targets = [] } = {}) {
  const row = 1 + SIZE * 3;
  const pixels = Buffer.alloc(row * SIZE);
  const put = (x, y, colour, alpha = 1) => {
    const p = y * row + 1 + x * 3;
    for (let c = 0; c < 3; c += 1) pixels[p + c] = Math.round(pixels[p + c] * (1 - alpha) + colour[c] * alpha);
  };
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) put(x, y, [30, 31, 34]);
  const text = (char, left, top) => GLYPHS[char].split(' ').forEach((bits, y) => [...bits].forEach((bit, x) => {
    if (bit === '1') for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) put(left + x * 2 + dx, top + y * 2 + dy, [220, 220, 225]);
  }));

  for (let i = 0; i < 64; i += 1) {
    const file = i % 8;
    const rank = Math.floor(i / 8);
    const left = EDGE + (flip ? 7 - file : file) * CELL;
    const top = EDGE + (flip ? rank : 7 - rank) * CELL;
    const colour = (file + rank) % 2 ? LIGHT : DARK;
    const tint = i === check ? TINT.check : i === selected ? TINT.selected : last.includes(i) ? TINT.last : null;
    const art = board[i] === '.' ? null : sprite(board[i]);
    const target = targets.includes(i);
    for (let y = 0; y < CELL; y += 1) {
      for (let x = 0; x < CELL; x += 1) {
        put(left + x, top + y, colour);
        if (tint) put(left + x, top + y, tint, 0.65);
        if (art) {
          const p = (y * CELL + x) * 4;
          if (art[p + 3]) put(left + x, top + y, art.subarray(p, p + 3), art[p + 3] / 255);
        }
        if (target) {
          // a dot on empty squares, a ring round pieces that can be taken
          const d = Math.hypot(x - CELL / 2 + 0.5, y - CELL / 2 + 0.5);
          if (art ? d > 27 && d < 32 : d < 10) put(left + x, top + y, TINT.target, 0.9);
        }
      }
    }
  }
  for (let i = 0; i < 8; i += 1) {
    const file = 'abcdefgh'[flip ? 7 - i : i];
    const rank = String(flip ? i + 1 : 8 - i);
    text(file, EDGE + i * CELL + CELL / 2 - 5, SIZE - EDGE + 4);
    text(rank, 6, EDGE + i * CELL + CELL / 2 - 7);
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(SIZE, 0);
  header.writeUInt32BE(SIZE, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(pixels)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

module.exports = { boardPng };
