'use strict';

const {
  ContainerBuilder, TextDisplayBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags,
} = require('discord.js');
const views = require('../network/views');
const brand = require('../../utils/brand');
const { calculate } = require('./calc');

const UNITS = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };

/** "1d2h30m" in seconds, or null. */
function duration(text) {
  const clean = String(text).toLowerCase().replace(/\s/g, '');
  if (!/^(\d{1,6}[smhdw])+$/.test(clean)) return null;
  return [...clean.matchAll(/(\d+)([smhdw])/g)].reduce((total, [, n, unit]) => total + Number(n) * UNITS[unit], 0);
}

const note = (title, body) => views.card(title, [body], { ephemeral: true });

function picture(title, url) {
  const container = new ContainerBuilder()
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`## ${title}\n[Open full size](${url})`))
    .addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(url)));
  const files = brand.decorate(container);
  return { components: [container], files, attachments: [], flags: MessageFlags.IsComponentsV2 };
}

const target = (i) => i.options.getUser('user') ?? i.user;
const nameOf = (user) => views.safe(user.globalName ?? user.username);

function createTools() {
  return {
    calc(i) {
      const input = i.options.getString('sum', true);
      try {
        const result = calculate(input);
        return i.reply(views.card('Calculator', [`\`${input.replace(/`/g, '')}\`\n## ${result.toLocaleString('en-US', { maximumFractionDigits: 10 })}`]));
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        return i.reply(note('Calculator', error.message));
      }
    },
    avatar(i) {
      const user = target(i);
      return i.reply(picture(`${nameOf(user)}'s avatar`, user.displayAvatarURL({ size: 1024 })));
    },
    async banner(i) {
      // Banners are only sent when the user is fetched directly.
      const user = await i.client.users.fetch(target(i).id, { force: true });
      const url = user.bannerURL?.({ size: 1024 });
      return i.reply(url ? picture(`${nameOf(user)}'s banner`, url) : note('Banner', `${nameOf(user)} has no banner.`));
    },
    userinfo(i) {
      const user = target(i);
      const created = Math.floor(user.createdTimestamp / 1000);
      const member = i.options.getMember?.('user') ?? (user.id === i.user.id ? i.member : null);
      const lines = [`**Username** ${views.safe(user.username)}`, `**ID** \`${user.id}\``, `**Created** <t:${created}:D> (<t:${created}:R>)`];
      if (member?.joinedTimestamp) lines.push(`**Joined this server** <t:${Math.floor(member.joinedTimestamp / 1000)}:D>`);
      if (user.bot) lines.push('**Bot account**');
      return i.reply(views.card(nameOf(user), [lines.join('\n')], { emoji: '', thumbnailUrl: user.displayAvatarURL({ size: 256 }) }));
    },
    timestamp(i) {
      const seconds = duration(i.options.getString('in') ?? '0s');
      if (seconds === null) return i.reply(note('Timestamp', 'Write the time like `30m`, `2h30m` or `3d`.'));
      const at = Math.floor(Date.now() / 1000) + seconds;
      const lines = ['f', 'F', 'D', 't', 'R'].map((style) => `<t:${at}:${style}> \u2192 \`<t:${at}:${style}>\``);
      return i.reply(note('Timestamp', lines.join('\n')));
    },
    ping: (i) => i.reply(note('Pong', `Gateway latency: **${Math.max(0, Math.round(i.client.ws.ping))} ms**`)),
  };
}

module.exports = { createTools, duration };
