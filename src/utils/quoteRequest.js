'use strict';

const MAX_QUOTE_LENGTH = 300;
const QUOTE_PAIRS = [['"', '"'], ['\u201C', '\u201D']]; // straight and phone "smart" quotes

function stripQuotes(text) {
  for (const [open, close] of QUOTE_PAIRS) {
    if (text.length >= 2 && text.startsWith(open) && text.endsWith(close)) {
      return text.slice(1, -1).trim();
    }
  }
  return text;
}

/**
 * Typed text makes the sender's own card (even inside a reply).
 * No text + reply quotes the replied message. Otherwise show usage.
 */
function quoteRequest(args, isReply) {
  if (args) {
    const text = stripQuotes(args);
    if (!text) return { type: 'usage' };
    if ([...text].length > MAX_QUOTE_LENGTH) return { type: 'tooLong', max: MAX_QUOTE_LENGTH };
    return { type: 'own', text };
  }
  return isReply ? { type: 'reply' } : { type: 'usage' };
}

function quoteHelp(prefix) {
  return [
    `**Get your own quote:** \`${prefix}quote "your text"\``,
    `**Quote someone else:** reply to their message with \`${prefix}quote\``,
  ].join('\n');
}

module.exports = { quoteRequest, quoteHelp, MAX_QUOTE_LENGTH };
