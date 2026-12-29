'use strict';

const isUrl = (value) => typeof value === 'string' && /^https?:\/\/\S+$/i.test(value) && value.length <= 512;

function parseColor(value) {
  const match = typeof value === 'string' && /^#?([0-9a-f]{6})$/i.exec(value.trim());
  return match ? parseInt(match[1], 16) : null;
}

module.exports = { isUrl, parseColor };
