'use strict';

const MAX_LENGTH = 5;

/** Returns an error message, or null when the prefix is usable. */
function prefixError(prefix) {
  if (typeof prefix !== 'string' || prefix.length === 0) return 'The prefix cannot be empty.';
  if (prefix.length > MAX_LENGTH) return `The prefix can be at most ${MAX_LENGTH} characters.`;
  if (/\s/u.test(prefix)) return 'The prefix cannot contain spaces.';
  if (prefix.startsWith('/')) return 'The prefix cannot start with "/" (reserved for slash commands).';
  if (/[@#<>`]/u.test(prefix)) return 'The prefix cannot contain @ # < > or backticks.';
  return null;
}

module.exports = { prefixError };
