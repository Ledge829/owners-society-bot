'use strict';
const emojis = require('../../utils/emojis');

// User cards (likes, dislikes, staff titles) and the staff-verified scam record.
const {
  ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ButtonStyle,
} = require('discord.js');
const views = require('../network/views');
const { EMOJI } = require('../../utils/ui');

const MAX_TITLES = 25;

const note = (body, options = {}) => views.card('Owners Society', [body], { ephemeral: true, ...options });
/** A title name ready to show: markdown is escaped, custom emojis are kept whole. */
const titleText = (name) => name.split(/(<a?:\w{2,32}:\d{15,22}>)/)
  .map((part, index) => (index % 2 ? part : part.replace(/([*_~`|\\<>@#[\]()])/g, '\\$1'))).join('');
/** For places that cannot draw emojis, such as the autocomplete list. */
const titleLabel = (name) => name.replace(emojis.CUSTOM, '').trim() || name.replace(emojis.CUSTOM, '$2');

const reply = (title, body) => views.card(title, [body]);
const reputation = (body) => views.card('Reputation', [body], { emoji: emojis.icon('Star') });

function createCards({ db, permissions, guildConfig, network }) {
  const q = {
    vote: db.prepare('SELECT value FROM votes WHERE guild_id = ? AND target_id = ? AND voter_id = ?'),
    setVote: db.prepare(`INSERT INTO votes (guild_id, target_id, voter_id, value, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (guild_id, target_id, voter_id) DO UPDATE SET value = excluded.value, created_at = excluded.created_at`),
    tally: db.prepare(`SELECT COALESCE(SUM(value = 1), 0) AS likes, COALESCE(SUM(value = -1), 0) AS dislikes
      FROM votes WHERE guild_id = ? AND target_id = ?`),
    vouch: db.prepare('INSERT OR IGNORE INTO vouches (guild_id, target_id, voucher_id, by_owner, created_at) VALUES (?, ?, ?, ?, ?)'),
    unvouch: db.prepare('DELETE FROM vouches WHERE guild_id = ? AND target_id = ? AND voucher_id = ?'),
    vouches: db.prepare('SELECT voucher_id, by_owner FROM vouches WHERE guild_id = ? AND target_id = ? ORDER BY created_at'),
    titles: db.prepare('SELECT * FROM titles WHERE guild_id = ? ORDER BY name'),
    title: db.prepare('SELECT * FROM titles WHERE guild_id = ? AND id = ?'),
    renameTitle: db.prepare('UPDATE titles SET name = ? WHERE id = ?'),
    addTitle: db.prepare('INSERT OR IGNORE INTO titles (guild_id, name) VALUES (?, ?)'),
    dropTitle: db.prepare('DELETE FROM titles WHERE id = ?'),
    dropTitleUsers: db.prepare('DELETE FROM user_titles WHERE title_id = ?'),
    give: db.prepare('INSERT OR IGNORE INTO user_titles (guild_id, user_id, title_id, given_by, given_at) VALUES (?, ?, ?, ?, ?)'),
    take: db.prepare('DELETE FROM user_titles WHERE guild_id = ? AND user_id = ? AND title_id = ?'),
    userTitles: db.prepare(`SELECT t.name FROM user_titles u JOIN titles t ON t.id = u.title_id
      WHERE u.guild_id = ? AND u.user_id = ? ORDER BY u.given_at`),
    addScam: db.prepare(`INSERT INTO scams (guild_id, user_id, username, details, amount, proof, added_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    scams: db.prepare('SELECT * FROM scams WHERE guild_id = ? AND user_id = ? ORDER BY id DESC'),
    scam: db.prepare('SELECT * FROM scams WHERE guild_id = ? AND id = ?'),
    scamByName: db.prepare('SELECT user_id, username FROM scams WHERE guild_id = ? AND lower(username) = ? LIMIT 1'),
    dropScam: db.prepare('DELETE FROM scams WHERE id = ?'),
  };

  const isAdmin = (i) => permissions.isAdmin(i.guild, i.user.id);
  const isStaff = (i) => isAdmin(i) || permissions.isStaff(i.guild, i.member);

  /** Mention, ID, exact username or replied-to message. Works by ID even after someone leaves. */
  async function resolve(message, args) {
    const raw = args.trim();
    if (!raw) {
      if (!message.reference?.messageId) return null;
      const referenced = await message.fetchReference().catch(() => null);
      return referenced?.author ?? null;
    }
    const id = /^<@!?(\d{15,22})>$/.exec(raw)?.[1] ?? /^\d{15,22}$/.exec(raw)?.[0];
    if (id) return message.client.users.fetch(id).catch(() => null);
    const name = raw.replace(/^@/, '').toLowerCase();
    if (!name || name.length > 32) return null;
    const found = await message.guild.members.fetch({ query: name, limit: 20 }).catch(() => null);
    const member = [...(found?.values() ?? [])].find((m) => m.user.username.toLowerCase() === name);
    if (member) return member.user;
    const record = q.scamByName.get(message.guildId, name);
    return record ? message.client.users.fetch(record.user_id).catch(() => null) : null;
  }

  /** The server owner's vouch is listed apart from the staff ones. */
  function vouchBlock(guildId, userId) {
    const all = q.vouches.all(guildId, userId);
    const staff = all.filter((v) => !v.by_owner).map((v) => `<@${v.voucher_id}>`);
    const owner = all.length > staff.length;
    const names = staff.length ? ` · ${staff.slice(0, 10).join(', ')}${staff.length > 10 ? ` and ${staff.length - 10} more` : ''}` : '';
    return `### Vouches\n**Thunderbolt vouch:** ${owner ? '✅ Vouched' : 'None yet'}\n**Staff vouches:** ${staff.length}${names}`;
  }

  async function vouch(message, args, adding, prefix) {
    const word = adding ? 'vouch' : 'unvouch';
    const say = (body) => message.reply(reply('Vouch', body));
    const { guild, author } = message;
    const owner = permissions.isOwner(guild, author.id);
    if (!owner && !permissions.isAdmin(guild, author.id) && !permissions.isStaff(guild, message.member)) {
      return say('Only staff and Thunderbolt can vouch.');
    }
    const user = await resolve(message, args);
    if (!user) return say(`I cannot find that user. Use \`${prefix}${word} @user\`, their ID or username.`);
    if (user.id === author.id) return say('You cannot vouch for yourself.');
    if (user.bot) return say('Bots do not have user cards.');
    const changed = Number(adding
      ? q.vouch.run(message.guildId, user.id, author.id, owner ? 1 : 0, Date.now()).changes
      : q.unvouch.run(message.guildId, user.id, author.id).changes);
    if (!changed) return say(adding ? `You already vouched for <@${user.id}>.` : `You have not vouched for <@${user.id}>.`);
    network.audit(message.guildId, author.id, `card.${word}`, { user: user.id });
    return say(adding ? `You vouched for <@${user.id}>.` : `You removed your vouch for <@${user.id}>.`);
  }

  function profileCard(guildId, user) {
    const { likes, dislikes } = q.tally.get(guildId, user.id);
    const titles = q.userTitles.all(guildId, user.id).map((t) => `${EMOJI.forward} **${titleText(t.name)}**`);
    const reports = q.scams.all(guildId, user.id).length;
    const blocks = [
      `\`${user.id}\`\n\n${emojis.icon('Like')} **${likes}** likes · ${emojis.icon('Dislike')} **${dislikes}** dislikes`,
      `### Titles\n${titles.join('\n') || 'No titles yet.'}`,
    ];
    if (reports) blocks.push(`${EMOJI.warning} **${reports} verified scam report(s).** Use \`${guildConfig.get(guildId).prefix}check ${user.id}\`.`);
    blocks.push(vouchBlock(guildId, user.id));
    return views.card(views.safe(user.globalName ?? user.username), blocks, {
      emoji: '', thumbnailUrl: user.displayAvatarURL({ extension: 'png', size: 256 }),
    });
  }

  function checkCard(guildId, user, page = 0) {
    const all = q.scams.all(guildId, user.id);
    const heading = `${views.safe(user.username)} · \`${user.id}\``;
    const look = { emoji: '', thumbnailUrl: user.displayAvatarURL({ extension: 'png', size: 256 }) };
    if (!all.length) {
      return views.card('Scam check', [`${heading}\n\nNo verified scam reports.`, '-# This is not a guarantee. Always deal carefully and use a trusted middleman.'], look);
    }
    const current = Math.min(Math.max(page, 0), all.length - 1);
    const report = all[current];
    const rows = all.length > 1 ? [views.row(
      views.button(`ck:${user.id}:${current - 1}`, 'Newer', ButtonStyle.Secondary, current === 0),
      views.button(`ck:${user.id}:${current + 1}`, `Older (${current + 1}/${all.length})`, ButtonStyle.Secondary, current >= all.length - 1),
    )] : [];
    return views.card(`${EMOJI.warning} Scam record`, [
      `${heading}\n**${all.length} verified report(s)**`,
      `### Report #${report.id}\n<t:${Math.floor(report.created_at / 1000)}:D>${report.amount ? ` · **Amount:** ${report.amount}` : ''}\n${report.details}`,
      `**Proof**\n${report.proof}`,
      '-# Verified and recorded by Owners Society staff.',
    ], { ...look, rows });
  }

  async function vote(message, args, value, prefix) {
    const word = value === 1 ? 'like' : 'dislike';
    const user = await resolve(message, args);
    if (!user) return message.reply(reputation(`I cannot find that user. Use \`${prefix}${word} @user\`, their ID or username.`));
    if (user.id === message.author.id) return message.reply(reputation(`You cannot ${word} yourself.`));
    if (user.bot) return message.reply(reputation('Bots do not have user cards.'));
    const old = q.vote.get(message.guildId, user.id, message.author.id)?.value;
    if (old === value) return message.reply(reputation(`You already ${word}d <@${user.id}>.`));
    q.setVote.run(message.guildId, user.id, message.author.id, value, Date.now());
    const { likes, dislikes } = q.tally.get(message.guildId, user.id);
    return message.reply(reputation(`${old ? 'Changed your vote: you now' : 'You'} ${word}d <@${user.id}>.\n\u200b\n${emojis.icon('Like')} ${likes} · ${emojis.icon('Dislike')} ${dislikes}`));
  }

  async function lookup(message, args, prefix, name, build) {
    const user = args || message.reference?.messageId ? await resolve(message, args) : message.author;
    if (!user) return message.reply(reply('Owners Society', `I cannot find that user. Use \`${prefix}${name} @user\`, their ID or username.`));
    return message.reply(build(message.guildId, user));
  }

  const titleCommands = {
    async create(i) {
      let name = i.options.getString('name', true).trim();
      if (!name) return note('Give the title a name.');
      if (q.titles.all(i.guildId).length >= MAX_TITLES) return note(`${MAX_TITLES} titles at most.`);
      if (q.titles.all(i.guildId).some((t) => t.name.toLowerCase() === name.toLowerCase())) return note('That title already exists.');
      name = await emojis.adopt(i.client, name);
      if (q.titles.all(i.guildId).some((t) => t.name.toLowerCase() === name.toLowerCase())) return note('That title already exists.');
      q.addTitle.run(i.guildId, name);
      return note(`Created the title **${titleText(name)}**. Staff can give it with \`/title give\`.`);
    },
    delete(i, title) {
      q.dropTitleUsers.run(title.id);
      q.dropTitle.run(title.id);
      return note(`Deleted **${titleText(title.name)}** and removed it from everyone.`);
    },
    give(i, title) {
      const user = i.options.getUser('user', true);
      if (user.bot) return note('Choose a person, not a bot.');
      const added = Number(q.give.run(i.guildId, user.id, title.id, i.user.id, Date.now()).changes);
      return note(added ? `Gave **${titleText(title.name)}** to <@${user.id}>.` : 'They already have that title.');
    },
    take(i, title) {
      const user = i.options.getUser('user', true);
      const removed = Number(q.take.run(i.guildId, user.id, title.id).changes);
      return note(removed ? `Removed **${titleText(title.name)}** from <@${user.id}>.` : 'They do not have that title.');
    },
  };

  function scamModal(userId) {
    const input = (id, label, style, required, max, placeholder) => new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(style).setRequired(required)
        .setMaxLength(max).setPlaceholder(placeholder),
    );
    return new ModalBuilder().setCustomId(`sm:${userId}`).setTitle('Verified scam report').addComponents(
      input('details', 'What happened', TextInputStyle.Paragraph, true, 1500, 'Facts only. No real names, addresses or other private info.'),
      input('amount', 'Amount (optional)', TextInputStyle.Short, false, 60, 'e.g. $50 in LTC'),
      input('proof', 'Proof links', TextInputStyle.Paragraph, true, 600, 'Message links to the proof or the ticket log'),
    );
  }

  /** Titles made before emojis were copied get their copies at startup. */
  async function adoptTitles(client, guildId) {
    for (const t of q.titles.all(guildId)) {
      const name = await emojis.adopt(client, t.name);
      if (name !== t.name) q.renameTitle.run(name, t.id);
    }
  }

  return {
    profileCard, checkCard, resolve, adoptTitles,
    /** Prefix commands. Returns false when the name is not one of ours. */
    async prefix(message, name, args, prefix) {
      if (name === 'like') await vote(message, args, 1, prefix);
      else if (name === 'dislike') await vote(message, args, -1, prefix);
      else if (name === 'vouch' || name === 'unvouch') await vouch(message, args, name === 'vouch', prefix);
      else if (name === 'card') await lookup(message, args, prefix, name, profileCard);
      else if (name === 'check') await lookup(message, args, prefix, name, checkCard);
      else return false;
      return true;
    },

    title(i) {
      const sub = i.options.getSubcommand();
      if ((sub === 'create' || sub === 'delete') && !isAdmin(i)) return i.reply(note('Only the owner or developer can create or delete titles.'));
      if (!isStaff(i)) return i.reply(note('Only staff can give out titles.'));
      if (sub === 'create') {
        // Copying an emoji can take longer than Discord waits for a reply.
        return i.deferReply({ flags: 64 })
          .then(() => titleCommands.create(i))
          .then((result) => i.editReply({ ...result, flags: 32768 }));
      }
      const title = q.title.get(i.guildId, Number(i.options.getString('title', true)));
      return i.reply(title ? titleCommands[sub](i, title) : note('Pick a title from the list.'));
    },

    scam(i) {
      if (i.options.getSubcommand() === 'remove') {
        if (!isAdmin(i)) return i.reply(note('Only the owner or developer can remove reports.'));
        const report = q.scam.get(i.guildId, i.options.getInteger('report', true));
        if (!report) return i.reply(note('There is no report with that number.'));
        q.dropScam.run(report.id);
        network.audit(i.guildId, i.user.id, 'scam.remove', { id: report.id, report });
        return i.reply(note(`Removed report #${report.id}.`));
      }
      if (!isStaff(i)) return i.reply(note('Only staff can add scam reports.'));
      const user = i.options.getUser('user', true);
      if (user.bot || user.id === i.user.id) return i.reply(note('Choose the person who was involved.'));
      return i.showModal(scamModal(user.id));
    },

    async submit(i, [userId]) {
      if (!isStaff(i)) return i.reply(note('Only staff can add scam reports.'));
      const user = await i.client.users.fetch(userId);
      const field = (id) => i.fields.getTextInputValue(id).trim();
      const [details, amount, proof] = [field('details'), field('amount'), field('proof')];
      if (!details || !/https?:\/\/\S+/.test(proof)) return i.reply(note('A report needs what happened and at least one proof link.'));
      const { lastInsertRowid } = q.addScam.run(i.guildId, user.id, user.username, details, amount || null, proof, i.user.id, Date.now());
      network.audit(i.guildId, i.user.id, 'scam.add', { id: Number(lastInsertRowid), user: user.id });
      return i.reply(note(`Saved report #${Number(lastInsertRowid)} for <@${user.id}>. It now shows on \`${guildConfig.get(i.guildId).prefix}check ${user.id}\`.`));
    },

    autocomplete(i) {
      if (!isStaff(i)) return i.respond([]);
      const typed = i.options.getFocused().toLowerCase();
      return i.respond(q.titles.all(i.guildId).filter((t) => titleLabel(t.name).toLowerCase().includes(typed))
        .slice(0, 25).map((t) => ({ name: titleLabel(t.name), value: String(t.id) })));
    },

    async button(i, [userId, page]) {
      const user = await i.client.users.fetch(userId);
      return i.update({ ...checkCard(i.guildId, user, Number(page)), flags: 32768 });
    },
  };
}

module.exports = { createCards };
