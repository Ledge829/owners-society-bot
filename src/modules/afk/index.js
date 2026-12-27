'use strict';

const { ButtonStyle } = require('discord.js');
const views = require('../network/views');

const MAX_REASON = 200;
const since = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;

/** Mentions are only noticed in channels the bot can read, so not in DMs or group DMs. */
function createAfk({ db, automod, guildId }) {
  const read = db.prepare('SELECT * FROM afk WHERE user_id = ?');
  const write = db.prepare('INSERT OR REPLACE INTO afk (user_id, reason, since) VALUES (?, ?, ?)');
  const clear = db.prepare('DELETE FROM afk WHERE user_id = ?');

  function set(userId, raw) {
    const reason = automod.censor(guildId, String(raw ?? '')
      .replace(/(https?:\/\/)?discord(\.gg|(app)?\.com\/invite)\/\S+/gi, '[invite]')
      .trim()).slice(0, MAX_REASON) || 'AFK';
    write.run(userId, reason, Date.now());
    return reason;
  }
  const card = (body, options) => views.card('AFK', [body], options);
  const shown = (reason) => views.safe(reason.slice(0, 60)) + reason.slice(60).replace(/([*_~`|\\<>@#[\]()])/g, '\\$1');

  return {
    get: (userId) => read.get(userId),

    async prefixSet(message, reason) {
      const saved = set(message.author.id, reason);
      await message.reply(card(`<@${message.author.id}> is now AFK: ${shown(saved)}`));
    },

    async slash(i) {
      const saved = set(i.user.id, i.options.getString('reason'));
      const away = i.guildId !== guildId ? '\n-# I cannot see messages in DMs, so use the button when you are back.' : '';
      await i.reply(card(`<@${i.user.id}> is now AFK: ${shown(saved)}${away}`, {
        rows: [views.row(views.button(`afk:${i.user.id}`, "I'm back", ButtonStyle.Secondary))],
      }));
    },

    async button(i, [userId]) {
      const hidden = { ephemeral: true };
      if (i.user.id !== userId) return i.reply(card('That is not your AFK.', hidden));
      const done = Number(clear.run(userId).changes) === 1;
      return i.reply(card(done ? 'Welcome back.' : 'You are not AFK.', hidden));
    },

    /** Clears the author's AFK and announces anyone mentioned who is away. */
    async onMessage(message) {
      const own = read.get(message.author.id);
      if (own) {
        clear.run(message.author.id);
        await message.reply(card(`Welcome back <@${message.author.id}>. You went AFK ${since(own.since)}.`));
      }
      const away = [...(message.mentions?.users?.values() ?? [])]
        .filter((u) => u.id !== message.author.id)
        .map((u) => read.get(u.id)).filter(Boolean).slice(0, 3);
      if (away.length) {
        await message.reply(card(away.map((r) => `<@${r.user_id}> is AFK: ${shown(r.reason)} · ${since(r.since)}`).join('\n')));
      }
    },
  };
}

module.exports = { createAfk };
