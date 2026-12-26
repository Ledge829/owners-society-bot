'use strict';

/** Splits "<prefix>name rest" into { name, args }, or returns null. */
function parsePrefixCommand(content, prefix) {
  if (!content.startsWith(prefix)) return null;
  const match = /^(\S+)(?:\s+([\s\S]*))?$/u.exec(content.slice(prefix.length));
  if (!match) return null;
  return { name: match[1].toLowerCase(), args: (match[2] ?? '').trim() };
}

module.exports = { parsePrefixCommand };
