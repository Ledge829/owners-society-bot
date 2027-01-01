'use strict';

// Giveaways (random winners when the time is up) and drops (first to claim wins).
const { randomInt } = require('node:crypto');
const { ButtonStyle, MessageFlags } = require('discord.js');
const views = require('../network/views');
const emojis = require('../../utils/emojis');

const COUNT_EVERY_MS = 5000; // a message counts at most this often, so spamming does not help
const MIN_MS = 10_000;
const MAX_MS = 30 * 86_400_000;
const UNITS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

/** "10m", "2h", "1d12h" to milliseconds; null when it is not a duration. */
function parseDuration(value) {
  const input = String(value).toLowerCase().replace(/\s+/g, '');
  if (!/^(\d{1,6}[smhdw])+$/.test(input)) return null;
  const total = [...input.matchAll(/(\d+)([smhdw])/g)].reduce((sum, [, n, unit]) => sum + Number(n) * UNITS[unit], 0);
  return total >= MIN_MS && total <= MAX_MS ? total : null;
}

const note = (body) => views.card('Giveaways', [body], { ephemeral: true, emoji: emojis.mark('Giveaways') });
const mentions = (ids) => ids.map((id) => `<@${id}>`).join(', ');

function createGiveaways({ db, permissions }) {
  const q = {
    count: db.prepare(`INSERT INTO message_counts (guild_id, user_id, count, last_at) VALUES (?, ?, 1, ?)
      ON CONFLICT (guild_id, user_id) DO UPDATE SET count = count + 1, last_at = excluded.last_at
      WHERE excluded.last_at - last_at >= ${COUNT_EVERY_MS}`),
    counted: db.prepare('SELECT count FROM message_counts WHERE guild_id = ? AND user_id = ?'),
    add: db.prepare(`INSERT INTO giveaways (guild_id, channel_id, kind, prize, winners, ends_at, min_messages, role_id, host_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    posted: db.prepare('UPDATE giveaways SET message_id = ? WHERE id = ?'),
    remove: db.prepare('DELETE FROM giveaways WHERE id = ?'),
    get: db.prepare('SELECT * FROM giveaways WHERE guild_id = ? AND id = ?'),
    recent: db.prepare('SELECT * FROM giveaways WHERE guild_id = ? ORDER BY id DESC LIMIT 50'),
    due: db.prepare('SELECT * FROM giveaways WHERE ended_at IS NULL AND ends_at <= ?'),
    claimEnd: db.prepare('UPDATE giveaways SET ended_at = ? WHERE id = ? AND ended_at IS NULL'),
    setWinners: db.prepare('UPDATE giveaways SET winner_ids = ? WHERE id = ?'),
    enter: db.prepare('INSERT OR IGNORE INTO giveaway_entries (giveaway_id, user_id) VALUES (?, ?)'),
    hostRole: db.prepare('SELECT host_role_id FROM giveaway_settings WHERE guild_id = ?'),
    setHostRole: db.prepare(`INSERT INTO giveaway_settings (guild_id, host_role_id) VALUES (?, ?)
      ON CONFLICT (guild_id) DO UPDATE SET host_role_id = excluded.host_role_id`),
    entries: db.prepare('SELECT user_id FROM giveaway_entries WHERE giveaway_id = ? ORDER BY rowid'),
  };

  /** The owner, the developer, and members with the event host role. */
  function canHost(i) {
    if (permissions.isAdmin(i.guild, i.user.id)) return true;
    const role = q.hostRole.get(i.guildId)?.host_role_id;
    return Boolean(role && i.member?.roles?.cache?.has(role));
  }

  function card(g, result = null) {
    const drop = g.kind === 'drop';
    const needs = [];
    if (g.min_messages) needs.push(`**${g.min_messages}** messages sent`);
    if (g.role_id) needs.push(`the <@&${g.role_id}> role`);
    const facts = [
      `**Winners:** ${g.winners}`,
      drop ? '**Drop:** first to claim wins' : `**${result ? 'Ended' : 'Ends'}:** <t:${Math.floor((result ? g.ended_at : g.ends_at) / 1000)}:R>`,
      `**Hosted by:** <@${g.host_id}>`,
    ];
    if (!drop) facts.push(`**Entries:** ${q.entries.all(g.id).length}`);
    if (needs.length) facts.push(`**Required:** ${needs.join(' and ')}`);
    const blocks = [`### ${g.prize}\n${facts.join('\n')}`];
    if (result) {
      blocks.push(result.winners.length
        ? `**Won by:** ${mentions(result.winners)}`
        : 'Nobody who qualified entered, so there is no winner.');
    }
    const label = result ? 'Ended' : drop ? 'Claim' : 'Enter';
    return views.card(drop ? 'Drop' : 'Giveaway', blocks, {
      emoji: emojis.mark('Giveaways'),
      rows: [views.row(views.button(`gw:enter:${g.id}`, label, ButtonStyle.Success, Boolean(result)))],
    });
  }

  /** Winners must still be in the server and still have the required role. */
  async function qualifies(guild, g, userId) {
    const member = await guild.members.fetch(userId).catch(() => null);
    return Boolean(member) && (!g.role_id || g.role_id === g.guild_id || member.roles.cache.has(g.role_id));
  }

  async function draw(guild, g, pool) {
    const left = [...pool];
    const winners = [];
    while (winners.length < g.winners && left.length) {
      const [userId] = left.splice(randomInt(left.length), 1);
      if (await qualifies(guild, g, userId)) winners.push(userId);
    }
    return winners;
  }

  async function announce(channel, g, winners, verb = 'won') {
    if (!winners.length) return;
    await channel.send({ content: `${mentions(winners)} ${verb} **${g.prize}**!`, allowedMentions: { users: winners } });
  }

  /** Ends once, even if the timer, the last claim and /gw end arrive together. */
  async function finish(client, row) {
    const now = Date.now();
    if (!Number(q.claimEnd.run(now, row.id).changes)) return false;
    const g = { ...row, ended_at: now };
    const entries = q.entries.all(g.id).map((e) => e.user_id);
    try {
      const channel = await client.channels.fetch(g.channel_id);
      // Drop claimers were checked as they claimed, and keep their place.
      const winners = g.kind === 'drop' ? entries : await draw(channel.guild, g, entries);
      q.setWinners.run(JSON.stringify(winners), g.id);
      const message = await channel.messages.fetch(g.message_id).catch(() => null);
      const { flags, ...edit } = card(g, { winners });
      await message?.edit({ ...edit, flags: MessageFlags.IsComponentsV2 });
      await announce(channel, g, winners);
    } catch (error) {
      console.warn(`Could not finish giveaway #${g.id}: ${error.message}`);
    }
    return true;
  }

  async function start(i, kind) {
    const prize = i.options.getString('prize', true).trim();
    const winners = i.options.getInteger('winners') ?? 1;
    const length = kind === 'gw' ? parseDuration(i.options.getString('duration', true)) : null;
    if (!prize) return note('Say what the prize is.');
    if (kind === 'gw' && !length) return note('Use a duration like `10m`, `2h` or `1d12h`, between 10 seconds and 30 days.');
    const channelId = i.options.getChannel('channel')?.id ?? i.channelId;
    const now = Date.now();
    const { lastInsertRowid } = q.add.run(i.guildId, channelId, kind, prize, winners, length && now + length,
      i.options.getInteger('messages'), i.options.getRole('role')?.id ?? null, i.user.id, now);
    const id = Number(lastInsertRowid);
    try {
      const channel = await i.guild.channels.fetch(channelId);
      const message = await channel.send(card(q.get.get(i.guildId, id)));
      q.posted.run(message.id, id);
    } catch (error) {
      console.warn(`Could not post giveaway: ${error.message}`);
      q.remove.run(id);
      return note(`I could not post in <#${channelId}>. Check that I can view it and send messages there.`);
    }
    return note(`${kind === 'drop' ? 'Drop' : 'Giveaway'} **#${id}** posted in <#${channelId}>.`);
  }

  async function reroll(i, g) {
    if (!g.ended_at) return note('That one is still running. Use `/gw end` first.');
    if (g.kind === 'drop') return note('Drops go to whoever claimed first, so they cannot be rerolled.');
    const previous = new Set(JSON.parse(g.winner_ids ?? '[]'));
    const pool = q.entries.all(g.id).map((e) => e.user_id).filter((id) => !previous.has(id));
    const channel = await i.client.channels.fetch(g.channel_id).catch(() => null);
    if (!channel) return note('The giveaway channel is gone.');
    const winners = await draw(channel.guild, g, pool);
    if (!winners.length) return note('Nobody else who qualifies entered.');
    // Remember everyone drawn so far, so another reroll picks someone new.
    q.setWinners.run(JSON.stringify([...previous, ...winners]), g.id);
    await announce(channel, g, winners, 'won the reroll for');
    return note('Rerolled.');
  }

  async function command(i) {
    if (i.commandName === 'gw' && i.options.getSubcommand() === 'hostrole') {
      if (!permissions.isAdmin(i.guild, i.user.id)) return i.reply(note('Only the owner or developer can set the event host role.'));
      const role = i.options.getRole('role', true);
      if (role.id === i.guildId) return i.reply(note('Pick a real role, not everyone.'));
      q.setHostRole.run(i.guildId, role.id);
      return i.reply(note(`<@&${role.id}> can now host giveaways and drops.`));
    }
    if (!canHost(i)) return i.reply(note('Only the owner, developer or an event host can run giveaways and drops.'));
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    let result;
    if (i.commandName === 'drop') result = await start(i, 'drop');
    else if (i.options.getSubcommand() === 'start') result = await start(i, 'gw');
    else {
      const g = q.get.get(i.guildId, Number(i.options.getString('giveaway', true)));
      if (!g) result = note('Pick one from the list.');
      else if (i.options.getSubcommand() === 'reroll') result = await reroll(i, g);
      else result = note(await finish(i.client, g) ? `Ended **#${g.id}**.` : 'That one has already ended.');
    }
    return i.editReply({ ...result, flags: MessageFlags.IsComponentsV2 });
  }

  async function enter(i, [, id]) {
    const g = q.get.get(i.guildId, Number(id));
    const closed = () => i.reply(note(g?.kind === 'drop' ? 'Too late, this drop has been claimed.' : 'This giveaway has ended.'));
    if (!g || g.ended_at || (g.ends_at && g.ends_at <= Date.now())) return closed();
    if (g.role_id && g.role_id !== g.guild_id && !i.member.roles.cache.has(g.role_id)) {
      return i.reply(note(`You need the <@&${g.role_id}> role to enter.`));
    }
    const sent = q.counted.get(i.guildId, i.user.id)?.count ?? 0;
    if (g.min_messages && sent < g.min_messages) {
      return i.reply(note(`You need **${g.min_messages}** messages to enter. You have **${sent}**.`));
    }
    // No await between the check above and this insert, so a drop cannot be over-claimed.
    if (!Number(q.enter.run(g.id, i.user.id).changes)) {
      return i.reply(note(g.kind === 'drop' ? 'You already claimed this drop.' : 'You are already entered.'));
    }
    if (g.kind !== 'drop') {
      // Redraws the giveaway with the new entry count, then confirms privately.
      await i.update({ ...card(g), flags: MessageFlags.IsComponentsV2 });
      return i.followUp(note(`You are in for **${g.prize}**. Good luck!`));
    }
    const full = q.entries.all(g.id).length >= g.winners;
    // Close it before the first await so nobody else gets in.
    const ending = full ? finish(i.client, g) : null;
    await i.reply(note(`You claimed **${g.prize}**!`));
    await ending;
    return undefined;
  }

  return {
    command,
    component: enter,
    count(message) {
      q.count.run(message.guildId, message.author.id, Date.now());
    },
    autocomplete(i) {
      if (!canHost(i)) return i.respond([]);
      const typed = i.options.getFocused().toLowerCase();
      return i.respond(q.recent.all(i.guildId)
        .map((g) => ({ name: `#${g.id} ${g.kind === 'drop' ? 'Drop' : 'Giveaway'} · ${g.ended_at ? 'ended' : 'running'} · ${g.prize}`.slice(0, 100), value: String(g.id) }))
        .filter((o) => o.name.toLowerCase().includes(typed)).slice(0, 25));
    },
    async endDue(client) {
      for (const row of q.due.all(Date.now())) await finish(client, row);
    },
  };
}

module.exports = { createGiveaways, parseDuration };
