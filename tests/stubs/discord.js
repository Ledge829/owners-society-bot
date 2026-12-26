'use strict';
// Minimal stand-in so the bot's own flow can run without the real library.
// It does NOT check that calls are valid for real discord.js or the Discord API.
const builder = () => {
  const data = { calls: [] };
  const proxy = new Proxy({}, {
    get(_t, key) {
      if (key === 'data') return data;
      if (key === 'toJSON') return () => data;
      if (key === 'then') return undefined;
      return (...args) => {
        data.calls.push([key, ...args]);
        if (typeof args[0] === 'function') args[0](builder());
        return proxy;
      };
    },
  });
  return proxy;
};
class Builder { constructor() { return builder(); } }
const enums = () => new Proxy({}, { get: (_t, key) => key });
const known = {
  MessageFlags: { IsComponentsV2: 32768, Ephemeral: 64 },
  User: class User {},
  GuildMember: class GuildMember {},
};
module.exports = new Proxy(known, {
  get(target, key) {
    if (key in target) return target[key];
    if (/Builder$/.test(key)) return Builder;
    return enums();
  },
});
