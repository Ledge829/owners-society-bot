'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const original = Module._resolveFilename;
Module._resolveFilename = function resolve(request, ...rest) {
  if (request === 'discord.js') return path.join(__dirname, 'stubs/discord.js');
  return original.call(this, request, ...rest);
};

const { openDatabase } = require('../src/database');
const { createServices } = require('../src/services/container');
const { createInteractionHandler } = require('../src/events/interactionCreate');
const { createMessageHandler } = require('../src/events/messageCreate');
const { parsePosition, pickDeleter, RETENTION_MS } = require('../src/modules/snipe/service');
const { extractCodes, lookupInvite } = require('../src/modules/network/invites');
const commands = require('../src/commands/definitions');

const config = { guildId: 'g', developerId: 'dev', ownerId: null, defaultPrefix: ',' };
const text = (payload) => JSON.stringify(payload, (k, v) => (v?.data?.calls ? v.data : v));

function world() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'osb-')), 'bot.db');
  const db = openDatabase(file);
  const rendered = [];
  const services = createServices(config, db, {
    render: async (input) => { rendered.push(input); return Buffer.from('png'); },
    pause: 0,
  });
  const invites = new Map([
    ['aaa', { guild: { id: 's1', name: 'Alpha' }, memberCount: 75000 }],
    ['bbb', { guild: { id: 's2', name: 'Beta' }, memberCount: 40000 }],
    ['nocount', { guild: { id: 's3', name: 'Gamma' }, memberCount: undefined }],
  ]);
  const sent = [];
  const dms = [];
  const roleAdds = [];
  const channel = {
    id: 'ticket1',
    isThread: () => false,
    permissionsFor: () => ({ has: () => true }),
    send: async (p) => { sent.push(p); return { id: `m${sent.length}`, pin: async () => {} }; },
    messages: { fetch: async () => ({ edit: async (p) => sent.push(p), delete: async () => {} }) },
    permissionOverwrites: { edit: async () => {} },
    setName: async () => {},
  };
  const client = {
    user: { id: 'bot' },
    fetchInvite: async (code) => {
      if (!invites.has(code)) throw Object.assign(new Error('Unknown Invite'), { code: 10006 });
      return invites.get(code);
    },
    users: { fetch: async () => ({ send: async (p) => dms.push(p) }) },
    channels: { fetch: async () => channel },
  };
  const guild = {
    id: 'g',
    ownerId: 'boss',
    vanityURLCode: 'owners',
    iconURL: () => 'icon',
    channels: { fetch: async () => channel, create: async () => channel },
    roles: { fetch: async (id) => ({ id, editable: true }) },
    members: { fetch: async (id) => ({ roles: { add: async (r) => roleAdds.push([id, r.id]) } }) },
    fetchAuditLogs: async () => ({ entries: new Map() }),
  };
  channel.guild = guild;
  const member = (id, roles = []) => ({ id, displayName: id, roles: { cache: new Map(roles.map((r) => [r, {}])) }, displayAvatarURL: () => 'a' });

  const onInteraction = createInteractionHandler(services);
  const onMessage = createMessageHandler(services);

  async function click(customId, userId, { roles = [], values } = {}) {
    const replies = [];
    const push = async (p) => replies.push(p);
    await onInteraction({
      customId, values, guildId: 'g', guild, channel, channelId: channel.id, client,
      user: { id: userId, username: userId }, member: member(userId, roles),
      isAutocomplete: () => false, isChatInputCommand: () => false, isButton: () => true, isStringSelectMenu: () => false,
      reply: push, editReply: push, update: push, followUp: push,
      deferReply: async () => {}, deferUpdate: async () => {},
    });
    return text(replies);
  }

  let n = 0;
  async function say(userId, content, extra = {}) {
    const replies = [];
    const message = {
      id: `msg${n += 1}`, guildId: 'g', guild, channel, channelId: channel.id, client, content,
      author: { id: userId, username: userId, bot: false, displayAvatarURL: () => 'a' },
      member: member(userId, extra.roles), attachments: new Map(), embeds: [], createdTimestamp: Date.now(),
      url: `https://discord.com/channels/g/c/${n}`, deletable: true, deleted: false,
      reply: async (p) => replies.push(p), react: async () => {},
      delete: async () => { message.deleted = true; },
      ...extra,
    };
    await onMessage(message);
    return { message, replies: text(replies) };
  }

  return { db, services, say, click, sent, dms, roleAdds, rendered, invites, client };
}

test('command definitions build', () => assert.equal(commands.length, 15));

test('automod deletes whole words only and respects bypasses', async () => {
  const w = world();
  w.services.automod.addWords('g', 'Bad, worse');
  assert.equal((await w.say('u', 'this is BAD!')).message.deleted, true);
  assert.equal((await w.say('u', 'badminton')).message.deleted, false);
  w.services.automod.addBypass('g', 'role', 'vip');
  assert.equal((await w.say('u', 'bad', { roles: ['vip'] })).message.deleted, false);
  assert.equal(w.services.automod.censor('g', 'so bad'), 'so ***');
  assert.equal(w.services.snipe.nth('ticket1', 1).type, 'automod');
});

test('snipe records deletes and edits, censors, and expires', async () => {
  const w = world();
  const { message } = await w.say('u', 'hello secretword');
  await w.services.snipeEvents.onDelete(message);
  w.services.automod.addWords('g', 'secretword');
  const out = (await w.say('other', ',s')).replies;
  assert.match(out, /hello \*\*\*/);
  assert.match(out, /Unknown/);
  const second = (await w.say('u', 'first version')).message;
  await w.services.snipeEvents.onUpdate(null, { ...second, content: 'second version' });
  assert.match((await w.say('other', ',snipe')).replies, /first version[\s\S]*second version/);
  assert.match((await w.say('other', ',snipe 2')).replies, /hello/);
  assert.match((await w.say('other', ',snipe 11')).replies, /from 1 to 10/);
  w.services.snipe.purge(Date.now() + RETENTION_MS + 1000);
  assert.match((await w.say('other', ',snipe')).replies, /Nothing to snipe/);
});

test('deletion attribution is conservative and one entry is used once', () => {
  const now = 100000;
  const entry = { id: 'e', targetId: 'u', channelId: 'c', executorId: 'mod', createdAt: now - 1000 };
  const used = new Set();
  const query = { authorId: 'u', channelId: 'c', now };
  assert.equal(pickDeleter([{ ...entry, createdAt: now - 60000 }], query, used), null);
  assert.equal(pickDeleter([entry], query, used), 'mod');
  assert.equal(pickDeleter([entry], query, used), null);
  assert.equal(parsePosition(''), 1);
  assert.equal(parsePosition('0'), null);
});

test('quote: own text, help, and censoring', async () => {
  const w = world();
  w.services.automod.addWords('g', 'rude');
  w.services.automod.addBypass('g', 'user', 'u');
  await w.say('u', ',quote "very rude words"');
  assert.equal(w.rendered[0].text, 'very *** words');
  assert.match((await w.say('v', ',quote')).replies, /Get your own quote/);
});

test('invites: parsing, and outages are not treated as invalid', async () => {
  assert.deepEqual(extractCodes('discord.gg/aaa https://discord.com/invite/b-b discord.gg/aaa'), ['aaa', 'b-b']);
  const down = { fetchInvite: async () => { throw Object.assign(new Error('x'), { code: 500 }); } };
  assert.equal((await lookupInvite(down, 'a')).reason, 'unavailable');
});

test('full network flow: submit, proof, review, role, restart-safe close, invalid invite', async () => {
  const w = world();
  const { network } = w.services;
  w.services.guildConfig.setStaffRole('g', 'staff', 'boss');
  network.changeThreshold('g', 100000, { roleId: 'role100' }, 'boss');
  const staff = { roles: ['staff'] };

  await w.click('net:open', 'u');
  const ticket = network.openTicket('g', 'u');
  assert.equal(ticket.status, 'collecting');
  assert.match(await w.click('net:open', 'u'), /already have a ticket/);

  await w.say('stranger', 'discord.gg/bbb');
  assert.equal(network.submissions(ticket.id).length, 0);
  await w.say('u', 'discord.gg/aaa discord.gg/bbb discord.gg/nocount discord.gg/dead');
  assert.equal(network.submissions(ticket.id).length, 3);
  assert.equal(network.total('g', 'u'), 0);

  assert.match(await w.click(`net:done:${ticket.id}`, 'stranger'), /Only the ticket owner/);
  await w.click(`net:done:${ticket.id}`, 'u');
  assert.equal(network.addSubmission(ticket.id, { serverId: 'late' }), 'locked');
  assert.match(await w.click(`net:proof:${ticket.id}`, 'u'), /at least one screenshot/);
  await w.say('u', '', { attachments: new Map([['1', { contentType: 'image/png', name: 'p', url: 'x' }]]) });
  await w.click(`net:proof:${ticket.id}`, 'u');
  assert.equal(network.ticket(ticket.id).status, 'review');

  assert.match(await w.click(`net:act:${ticket.id}:verify:s1`, 'u'), /Only staff/);
  await w.click(`net:review:${ticket.id}`, 's', staff);
  await w.click(`net:act:${ticket.id}:verify:s1`, 's', staff);
  await w.click(`net:act:${ticket.id}:only:s2`, 's', staff);
  assert.match(await w.click(`net:act:${ticket.id}:verify:s3`, 's', staff), /No member count/);
  assert.match(await w.click(`net:act:${ticket.id}:verify:s1`, 's', staff), /already processed/);
  assert.equal(network.total('g', 'u'), 115000);
  assert.equal(w.roleAdds.length, 0);
  await w.click(`net:finish:${ticket.id}`, 's', staff);
  assert.match(await w.click(`net:finish:${ticket.id}`, 's2', staff), /already been processed/);

  const threshold = network.thresholds('g').find((t) => t.members === 100000);
  await w.click(`net:role:${ticket.id}`, 's', { ...staff, values: [String(threshold.id)] });
  assert.deepEqual(w.roleAdds, [['u', 'role100']]);

  assert.equal(network.dueTickets().length, 0);
  assert.equal(network.dueTickets(Date.now() + 3_600_001).length, 1);
  w.db.prepare('UPDATE tickets SET close_at=0').run();
  await w.services.tickets.closeDue(w.client);
  assert.equal(network.ticket(ticket.id).status, 'closed');
  assert.match(await w.click(`net:role:${ticket.id}`, 's', staff), /closed/);

  w.invites.delete('aaa');
  await w.services.checkInvites(w.client, Date.now() + 2 * 86_400_000);
  assert.equal(network.total('g', 'u'), 40000);
  assert.equal(network.server('g', 'u', 's1').invalid, 1);
  assert.equal(w.dms.length, 1);
});

test('1K minimum, remove server, close button and /user servers', async () => {
  const w = world();
  const { network } = w.services;
  w.services.guildConfig.setStaffRole('g', 'staff', 'boss');
  w.invites.set('tiny', { guild: { id: 's9', name: 'Tiny' }, memberCount: 400 });
  await w.click('net:open', 'u');
  const ticket = network.openTicket('g', 'u');
  assert.match(text(w.sent[0]), /Verify Your Network/);
  await w.say('u', 'discord.gg/tiny');
  assert.match(text(w.sent.at(-1)), /600 more members/);
  assert.match(await w.click(`net:done:${ticket.id}`, 'u'), /at least 1,000/);
  await w.say('u', 'discord.gg/aaa');
  assert.match(text(w.sent.at(-1)), /75,400/);
  assert.match(await w.click(`net:remove:${ticket.id}`, 'x'), /Only the ticket owner/);
  await w.click(`net:drop:${ticket.id}`, 'u', { values: ['s1'] });
  assert.equal(network.submissions(ticket.id).length, 1);
  assert.deepEqual(network.thresholds('g').map((t) => t.members), [100000, 200000, 500000, 1000000]);

  assert.match(await w.click(`net:close:${ticket.id}`, 'x'), /owner or staff/);
  await w.click(`net:close:${ticket.id}`, 'u');
  assert.equal(network.ticket(ticket.id).status, 'collecting');
  await w.click(`net:confirmclose:${ticket.id}`, 'u');
  assert.equal(network.ticket(ticket.id).status, 'closed');

  for (let n = 0; n < 12; n += 1) {
    network.addServer('g', 'u', { serverId: `p${n}`, name: `Server ${n}`, inviteCode: `c${n}`, memberCount: 100000 }, 'staff');
  }
  const replies = [];
  const target = { id: 'u', displayAvatarURL: () => 'a' };
  await createInteractionHandler(w.services)({
    guildId: null, user: { id: 'other' }, commandName: 'user',
    options: { getUser: () => target },
    isAutocomplete: () => false, isChatInputCommand: () => true,
    reply: async (p) => replies.push(p),
  });
  const out = text(replies);
  assert.match(out, /1,200,000/);
  assert.match(out, /Total Network/);
  assert.match(out, /1\/2/);
});

function interaction(extra) {
  const out = [];
  const push = async (p) => out.push(p);
  return {
    out,
    i: {
      guildId: null, user: { id: 'u' }, values: [],
      isAutocomplete: () => false, isChatInputCommand: () => false, isButton: () => false, isStringSelectMenu: () => false,
      reply: push, update: push, editReply: push, followUp: push, showModal: push,
      deferReply: async () => {}, deferUpdate: async () => {}, ...extra,
    },
  };
}

test('network freeze blocks tickets and lookups, then comes back', async () => {
  const w = world();
  w.services.guildConfig.setStaffRole('g', 'staff', 'boss');
  w.services.guildConfig.set('g', 'networkEnabled', false, 'boss');
  assert.match(await w.click('net:open', 'u'), /paused/);
  assert.equal(w.services.network.openTicket('g', 'u'), undefined);
  w.services.guildConfig.set('g', 'networkEnabled', true, 'boss');
  await w.click('net:open', 'u');
  assert.ok(w.services.network.openTicket('g', 'u'));
});

test('wallets work outside the server, reject secrets and never invent balances', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'osb-')), 'bot.db');
  const ok = (body) => ({ ok: true, json: async () => body });
  const fetchImpl = async (url) => {
    if (url.includes('coingecko')) return ok({ litecoin: { usd: 100 }, tether: { usd: 1 } });
    if (url.includes('litecoinspace')) return ok({ chain_stats: { funded_txo_sum: 300000000, spent_txo_sum: 100000000 } });
    return { ok: false, status: 500 };
  };
  const services = createServices(config, openDatabase(file), { render: null, fetchImpl });
  const run = createInteractionHandler(services);
  const submit = async (asset, network, address) => {
    const { i, out } = interaction({
      customId: `w:save:${asset}:${network}`, isButton: () => false, isStringSelectMenu: () => false,
      fields: { getTextInputValue: (id) => (id === 'address' ? address : '') },
    });
    await run(i);
    return text(out);
  };
  const ltc = `ltc1q${'a'.repeat(38)}`;
  assert.match(await submit('LTC', 'litecoin', ltc), /Saved/);
  assert.match(await submit('USDT', 'bsc', `0x${'1'.repeat(40)}`), /Saved/);
  assert.match(await submit('ETH', 'ethereum', `0x${'a'.repeat(64)}`), /private key/);
  assert.match(await submit('CUSTOM', 'custom', 'word word word word'), /seed phrase/);
  assert.equal(services.wallets.list('u').length, 2);

  const bal = interaction({ commandName: 'mybal', isChatInputCommand: () => true });
  await run(bal.i);
  assert.match(text(bal.out), /\$200\.00 USD/);
  assert.match(text(bal.out), /1 unavailable/);
  const other = interaction({ customId: 'w:hide:u:1', user: { id: 'x' }, isButton: () => true });
  await run(other.i);
  assert.match(text(other.out), /not your balances/);
  assert.equal(services.wallets.remove('x', services.wallets.list('u')[0].id), false);
});

test('afk: +afk and the prefix set it, mentions announce it, talking clears it', async () => {
  const w = world();
  await w.say('u', '+afk lunch discord.gg/abc');
  assert.match(w.services.afk.get('u').reason, /lunch \[invite\]/);
  const ping = await w.say('v', 'hi', { mentions: { users: new Map([['u', { id: 'u' }]]) } });
  assert.match(ping.replies, /is AFK/);
  assert.match((await w.say('u', 'back')).replies, /Welcome back/);
  assert.equal(w.services.afk.get('u'), undefined);
  await w.say('u', ',afk');
  assert.ok(w.services.afk.get('u'));
});

test('staff add via /userservers while tickets are frozen', async () => {
  const w = world();
  w.services.guildConfig.setStaffRole('g', 'staff', 'boss');
  w.services.guildConfig.set('g', 'networkEnabled', false, 'boss');
  const { i, out } = interaction({
    guildId: 'g', commandName: 'userservers', isChatInputCommand: () => true, client: w.client,
    guild: { id: 'g', ownerId: 'boss' }, member: { roles: { cache: new Map([['staff', {}]]) } },
    options: {
      getSubcommand: () => 'add', getString: () => 'discord.gg/aaa', getInteger: () => null,
      getUser: () => ({ id: 'owner1', bot: false }),
    },
  });
  await createInteractionHandler(w.services)(i);
  assert.match(text(out), /75,000/);
  assert.equal(w.services.network.total('g', 'owner1'), 75000);
});

test('brand settings persist and coin emojis resolve by name', () => {
  const w = world();
  w.services.brandStore.set('g', { color: 0xff0000, thumbnail: Buffer.from('x'), thumbnail_ext: 'png' });
  assert.equal(require('../src/utils/brand').color(), 0xff0000);
  assert.equal(require('../src/utils/brand').thumbnail('a').url, 'attachment://thumb.png');
  w.services.brandStore.reset('g');
  const { panel } = require('../src/utils/ui');
  assert.match(text(panel('t', 'b')), /line\.gif/);
  w.services.brandStore.set('g', { line: 'solid' });
  assert.match(text(panel('t', 'b')), /line\.png/);
  w.services.brandStore.reset('g');
  assert.match(text(require('../src/utils/ui').panel('t', 'b')), /\*\*<https:\/\/discord\.gg\/ownerssociety>\*\*/);
  const emojis = require('../src/utils/emojis');
  emojis.register([{ id: '1', name: 'bnb' }]);
  assert.equal(emojis.tag('BNB'), '<:bnb:1> ');
  assert.equal(emojis.coin('BTC'), null);
  const png = require('../src/utils/png').solidPng(0x123456);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});

test('guides: separate free and premium panels, grant and revoke without channel changes', async () => {
  const w = world();
  const run = createInteractionHandler(w.services);
  const roles = new Set();
  const created = [];
  const perms = [];
  let deleted = false;
  const room = {
    id: 'vipchan', send: async (p) => w.sent.push(p), delete: async () => { deleted = true; },
    permissionOverwrites: { edit: async (id, allow) => perms.push([id, allow.ViewChannel]) },
  };
  const guild = {
    id: 'g', ownerId: 'boss',
    channels: { fetch: async () => room, create: async (options) => { created.push(options); return { ...room, id: 't1' }; } },
    members: { fetch: async () => ({ roles: { add: async (r) => roles.add(r), remove: async (r) => roles.delete(r) } }) },
  };
  const step = async (user, extra) => {
    const x = interaction({
      guildId: 'g', guild, channel: room, channelId: extra.channelId ?? 'c1', client: { user: { id: 'bot' } },
      user: { id: user, username: user }, member: { roles: { cache: new Set() } }, ...extra,
    });
    await run(x.i);
    return text(x.out);
  };
  const command = (commandName, sub, strings = {}) => ({
    commandName, isChatInputCommand: () => true,
    options: {
      getSubcommand: () => sub, getString: (k) => strings[k] ?? null, getAttachment: () => null,
      getChannel: () => (sub === 'setup' ? { id: 'vipchan' } : null), getRole: () => ({ id: 'vip' }), getUser: () => ({ id: 'u' }),
    },
  });
  const button = (customId, extra = {}) => ({ customId, isButton: () => true, ...extra });
  const submit = (customId, value) => ({ customId, isModalSubmit: () => true, fields: { getTextInputValue: () => value } });
  const pick = (value) => ({ customId: 'g:pick', values: [value], isStringSelectMenu: () => true });

  assert.match(await step('u', command('guide', 'panel')), /Only the owner/);
  await step('boss', command('guide', 'panel'));
  assert.doesNotMatch(text(w.sent.at(-1)), /Get Premium|g:buy/);
  assert.match(text(w.sent.at(-1)), /Building Your Own Ocm/);
  assert.deepEqual(w.services.guides.list('g', 'free').map((g) => g.name), ['Growing Network?', 'Building Repute']);
  const [secret] = w.services.guides.list('g', 'premium');

  await step('boss', submit('gm:guide:1', 'free words'));
  await step('boss', submit(`gm:guide:${secret.id}`, 'secret words'));
  assert.match(await step('u', pick('1')), /free words/);
  assert.doesNotMatch(await step('u', button('g:open:premium')), /Building Your Own/);
  assert.match(await step('u', pick(String(secret.id))), /needs premium/);
  assert.match(await step('u', button(`g:read:${secret.id}:0`)), /needs premium/);
  assert.match(await step('u', submit('gm:guide:1', 'hacked')), /Only the owner/);

  assert.match(await step('u', button('g:buy')), /no longer opened/); // old panels
  assert.equal(created.length, 0);
  assert.match(await step('u', command('premium', 'grant')), /Only the owner/);
  assert.match(await step('boss', command('premium', 'grant')), /setup/);
  await step('boss', command('premium', 'setup'));
  assert.deepEqual(perms, []);
  await step('boss', command('premium', 'grant'));
  assert.ok(roles.has('vip'));
  assert.match(await step('u', pick(String(secret.id))), /secret words/);
  await step('boss', command('guide', 'panel', { version: 'premium' }));
  assert.match(text(w.sent.at(-1)), /Browse Premium Guides/);
  await step('boss', command('premium', 'revoke'));
  assert.ok(!roles.has('vip'));
  assert.match(await step('u', pick(String(secret.id))), /needs premium/);

  await step('boss', submit('gm:guide:1', 'word '.repeat(900)));
  assert.match(await step('u', pick('1')), /Next \(1\/2\)/);
});

test('coin emojis are uploaded when missing, and memecoins are not offered', async () => {
  const emojis = require('../src/utils/emojis');
  const { NETWORKS, MENU, isMemecoin } = require('../src/modules/wallet/chains');
  const made = [];
  const client = { application: { emojis: { create: async ({ name }) => { made.push(name); return { id: `9${made.length}`, name }; } } } };
  const fetchImpl = async (url) => ({
    ok: true,
    json: async () => new URL(url).searchParams.get('ids').split(',').map((id) => ({ id, image: `https://img/large/${id}.png` })),
    arrayBuffer: async () => new ArrayBuffer(8),
  });
  await emojis.upload(client, fetchImpl);
  assert.ok(made.includes('Ethereum') && made.includes('Litecoin'));
  assert.deepEqual(emojis.missing(), []);
  for (const key of MENU.filter((k) => k !== 'custom' && NETWORKS[k])) assert.ok(emojis.coin(NETWORKS[key].coin), key);
  assert.ok(!NETWORKS.dogecoin && !MENU.includes('dogecoin'));
  assert.ok(isMemecoin('my PEPE bag') && isMemecoin('Dogecoin') && !isMemecoin('cold wallet'));
});

test('cards: one vote each, staff titles, verified scam records', async () => {
  const w = world();
  w.services.guildConfig.setStaffRole('g', 'staff', 'boss');
  const person = (id) => ({ id, username: `name${id[0]}`, displayAvatarURL: () => `https://a/${id}` });
  const [ann, bob] = ['111111111111111111', '222222222222222222'];
  w.client.users.fetch = async (id) => person(id);
  const last = async (user, content) => (await w.say(user, content)).replies;

  const voted = await last(ann, `,like <@${bob}>`);
  assert.match(voted, /liked/);
  assert.match(voted, /Reputation/);
  assert.match(await last(ann, `,like ${bob}`), /already liked/);
  assert.match(await last(ann, `,dislike ${bob}`), /Changed your vote/);
  assert.match(await last(ann, `,like ${ann}`), /cannot like yourself/);
  assert.match(await last(ann, `,card ${bob}`), /\*\*0\*\* likes · 👎 \*\*1\*\*/);
  assert.match(await last(ann, `,check ${bob}`), /No verified scam reports/);

  assert.match(await last(ann, `,vouch ${bob}`), /Only staff/);
  const mod = async (content) => (await w.say('333333333333333333', content, { roles: ['staff'] })).replies;
  assert.match(await mod(`,vouch ${bob}`), /You vouched/);
  assert.match(await mod(`,vouch ${bob}`), /already vouched/);
  assert.match(await mod(',vouch 333333333333333333'), /yourself/);
  assert.match(await last(ann, `,card ${bob}`), /Thunderbolt vouch:\*\* None yet.*Staff vouches:\*\* 1 · <@333333333333333333>/);
  await w.say('boss', `,vouch ${bob}`);
  assert.match(await last(ann, `,card ${bob}`), /Thunderbolt vouch:\*\* ✅ Vouched.*Staff vouches:\*\* 1 ·/);
  assert.match(await mod(`,unvouch ${bob}`), /removed your vouch/);
  assert.match(await last(ann, `,card ${bob}`), /Staff vouches:\*\* 0/);

  const run = createInteractionHandler(w.services);
  const step = async (user, roles, extra) => {
    const x = interaction({
      guildId: 'g', guild: { id: 'g', ownerId: 'boss' }, client: w.client, user: { id: user },
      member: { roles: { cache: new Set(roles) } }, ...extra,
    });
    await run(x.i);
    return text(x.out);
  };
  const command = (commandName, sub, values = {}) => ({
    commandName, isChatInputCommand: () => true,
    options: { getSubcommand: () => sub, getString: (k) => values[k], getInteger: (k) => values[k], getUser: () => person(bob) },
  });
  const report = (proof) => ({
    customId: `sm:${bob}`, isModalSubmit: () => true,
    fields: { getTextInputValue: (k) => ({ details: 'took payment, sent nothing', amount: '$5', proof })[k] },
  });

  assert.match(await step('s', ['staff'], command('title', 'create', { name: 'Legend' })), /Only the owner/);
  await step('boss', [], command('title', 'create', { name: 'Legend' }));
  assert.match(await step('u', [], command('title', 'give', { title: '1' })), /Only staff/);
  await step('s', ['staff'], command('title', 'give', { title: '1' }));
  assert.match(await last(ann, `,card ${bob}`), /Legend/);

  assert.match(await step('u', [], report('https://x/1')), /Only staff/);
  assert.match(await step('s', ['staff'], report('trust me')), /proof link/);
  assert.match(await step('s', ['staff'], report('https://x/1')), /Saved report #1/);
  assert.match(await last(ann, `,check ${bob}`), /took payment/);
  assert.match(await last(ann, `,card ${bob}`), /verified scam report/);
  assert.match(await step('s', ['staff'], command('scam', 'remove', { report: 1 })), /Only the owner/);
  await step('boss', [], command('scam', 'remove', { report: 1 }));
  assert.match(await last(ann, `,check ${bob}`), /No verified scam reports/);
});

test('tools: calculator is safe and works outside the server', async () => {
  const { calculate } = require('../src/modules/tools/calc');
  assert.equal(calculate('(20+5)*4'), 100);
  assert.equal(calculate('200*15%'), 30);
  assert.equal(calculate('-2^2'), -4);
  assert.equal(calculate('2^3^2'), 512);
  assert.equal(calculate('0.1+0.2'), 0.3);
  for (const bad of ['process.exit()', '1/0', '2+', '(1', '']) assert.throws(() => calculate(bad), RangeError);
  assert.equal(require('../src/modules/tools').duration('1d2h30m'), 95400);
  const w = world();
  const x = interaction({ commandName: 'calc', isChatInputCommand: () => true, options: { getString: () => '6*7' } });
  await createInteractionHandler(w.services)(x.i);
  assert.match(text(x.out), /42/);
});

test('wallet detail: last five transfers, real totals, copy and no made-up history', async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'osb-')), 'bot.db');
  const ltc = `ltc1q${'a'.repeat(38)}`;
  const eth = `0x${'1'.repeat(40)}`;
  const ok = (body) => ({ ok: true, json: async () => body });
  const fetchImpl = async (url) => {
    if (url.includes('coingecko')) return ok({ litecoin: { usd: 100 }, ethereum: { usd: 10 }, binancecoin: { usd: 1 } });
    const receipt = (n) => ({
      txid: `tx${n}`, status: { confirmed: true, block_time: 1000 + n },
      vin: [{ prevout: { scriptpubkey_address: 'other', value: 5 } }], vout: [{ scriptpubkey_address: ltc, value: 100000000 }],
    });
    const spend = {
      txid: 'spend', status: { confirmed: true, block_time: 2000 }, vin: [{ prevout: { scriptpubkey_address: ltc, value: 500000000 } }],
      vout: [{ scriptpubkey_address: 'other', value: 100000000 }, { scriptpubkey_address: ltc, value: 400000000 }],
    };
    if (url.endsWith('/txs') || url.endsWith('/txs/chain')) return ok([spend, receipt(0), receipt(1), receipt(2), receipt(3)]);
    if (url.endsWith('/chain/tx3')) return ok([receipt(4), receipt(5), receipt(6)]);
    if (url.includes('litecoinspace')) return ok({ chain_stats: { funded_txo_sum: 1100000000, spent_txo_sum: 500000000, tx_count: 8 } });
    if (url.includes('action=txlistinternal')) return ok({ result: [] });
    if (url.includes('eth.blockscout')) {
      return ok({ result: [{ hash: '0xabc', timeStamp: '5', from: eth, to: '0x2', value: '1000000000000000000', isError: '0' }] });
    }
    if (url.includes('publicnode')) return ok({ result: '0x0' });
    return { ok: false, status: 500 };
  };
  const services = createServices(config, openDatabase(file), { render: null, fetchImpl });
  services.wallets.save('u', { asset: 'LTC', network: 'litecoin', address: ltc });
  services.wallets.save('u', { asset: 'ETH', network: 'ethereum', address: eth });
  services.wallets.save('u', { asset: 'BNB', network: 'bsc', address: eth });
  const run = createInteractionHandler(services);
  const step = async (extra) => {
    const x = interaction(extra);
    await run(x.i);
    return { out: text(x.out), raw: x.out };
  };
  const ids = services.wallets.list('u').map((w) => String(w.id));
  const pick = (id, action = 'pick', hidden = 0) => step({ customId: `w:${action}:u:${hidden}`, values: [id], isStringSelectMenu: () => true });

  const first = (await pick(ids[0])).out;
  assert.match(first, /Litecoin Balance/);
  // 7 receipts of 1 LTC; the 4 LTC of change coming back is not counted as received.
  assert.match(first, /Total Amount Received:\*\* \$700\.00/);
  assert.match(first, /Total Amount Sent:\*\* \$100\.00/);
  assert.match(first, /w:home:u:0/);
  assert.doesNotMatch((await pick(ids[0], 'pick', 1)).out, /\$700/);
  assert.match((await step({ customId: 'w:home:u:0', isButton: () => true })).out, /My Balances/);
  assert.equal(first.match(/View transaction/g).length, 5);
  const second = (await pick(ids[1], 'show')).out;
  assert.match(second, /➖ \*\*\$10\.00/);
  assert.match(second, /Total Amount Sent \(approx\.\):\*\* \$10\.00/);
  assert.match((await pick(ids[2])).out, /Not available for this network/);
  assert.equal((await step({ customId: `w:copy:u:${ids[0]}`, isButton: () => true })).raw[0].content, ltc);
  assert.match((await step({ customId: `w:copy:u:${ids[0]}`, user: { id: 'x' }, isButton: () => true })).out, /not your balances/);
  const bal = (values) => step({
    commandName: 'bal', isChatInputCommand: () => true, options: { getString: (k) => values[k] ?? null },
  });
  const seen = (await bal({ address: ltc })).out;
  assert.match(seen, /Litecoin Balance/);
  assert.doesNotMatch(seen, /Switch wallet/);
  assert.match((await step({ customId: `w:addr:${ltc}`, user: { id: 'x' }, isButton: () => true })).raw[0].content, /^ltc1q/);
  assert.match((await bal({ address: eth })).out, /Ethereum Balance/);
  assert.match((await bal({ address: eth, network: 'bsc', coin: 'USDT' })).out, /USDT Balance/);
  assert.match((await bal({ address: `0x${'a'.repeat(64)}` })).out, /private key/);
  assert.match((await bal({ address: ltc, coin: 'USDT' })).out, /not supported/);
  assert.equal(services.wallets.list('u').length, 3);

  assert.equal(require('../src/modules/wallet/history').tronHex('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'), '41a614f803b6fd780986a42c78ec9c7f77e6ded13c');
});

test('wallet totals: retried, resumed and never shown unfinished; the newest click wins', async () => {
  const { createHistory } = require('../src/modules/wallet/history');
  const address = `ltc1q${'b'.repeat(38)}`;
  const tx = (n) => ({ txid: `t${n}`, status: { confirmed: true, block_time: n }, vin: [], vout: [{ scriptpubkey_address: address, value: 100 }] });
  const all = Array.from({ length: 60 }, (_, n) => tx(n));
  let broken = true;
  let flaky = 2;
  const fetchImpl = async (url) => {
    const ok = (body) => ({ ok: true, json: async () => body });
    if (url.endsWith(address)) return ok({ chain_stats: { tx_count: 60, funded_txo_sum: 6000, spent_txo_sum: 0 } });
    if (url.endsWith('/txs')) return ok(all.slice(0, 25));
    const after = url.split('/txs/chain')[1].slice(1);
    if (after === 't24' && flaky) { flaky -= 1; return { ok: false, status: 429 }; }
    if (after === 't49' && broken) return { ok: false, status: 500 };
    const from = after ? all.findIndex((t) => t.txid === after) + 1 : 0;
    return ok(all.slice(from, from + 25));
  };
  const history = createHistory({ fetchImpl, pauseMs: 1, waitMs: 500 });
  const wallet = { network: 'litecoin', asset: 'LTC', address };
  const first = await history(wallet);
  assert.equal(first.received, undefined);
  assert.equal(first.scanning.read, 50);
  assert.equal(first.list.length, 5);
  broken = false;
  const second = await history(wallet);
  assert.equal(second.scanning, null);
  assert.equal(second.received, 0.00006);
  assert.equal(second.sent, 0);
});

test('the logo uses the application copy of the emoji', async () => {
  const emojis = require('../src/utils/emojis');
  const made = [];
  const client = { application: { emojis: { create: async ({ name }) => { made.push(name); return { id: '42' }; } } } };
  await emojis.copyMarks(client, [{ name: 'Forward', id: '7' }], async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) }));
  assert.deepEqual(made, ['Giveaways', 'Ocm', 'Paragon']);
  assert.equal(emojis.mark('Ocm'), '<:Ocm:42>');
  assert.match(text(require('../src/utils/ui').panel('t', 'b')), /<:Ocm:42>/);
});

test('totals for account chains: whole history, fees counted, partial and BSC key handled', async () => {
  const { createHistory } = require('../src/modules/wallet/history');
  const me = `0x${'1'.repeat(40)}`;
  const ok = (body) => ({ ok: true, json: async () => body });
  const fetchImpl = async (url, options) => {
    if (url.includes('moralis')) {
      assert.equal(options.headers['X-API-Key'], 'k');
      const row = (from, to, value) => ({ from_address: from, to_address: to, value, transaction_hash: '0xh', block_timestamp: '2026-12-01T00:00:00Z' });
      return ok(url.includes('cursor=') ? { result: [row(me, '0x2', `3${'0'.repeat(18)}`)], cursor: null }
        : { result: [row('0x2', me, `10${'0'.repeat(18)}`)], cursor: 'next' });
    }
    if (url.includes('action=txlistinternal')) return ok({ result: [{ from: '0x9', to: me, value: '500000000000000000', isError: '0' }] });
    if (url.includes('action=txlist')) {
      return ok({ result: [
        { from: '0x2', to: me, value: '2000000000000000000', isError: '0' },
        { from: me, to: '0x2', value: '1000000000000000000', isError: '0', gasUsed: '100000', gasPrice: '1000000000000' },
      ] });
    }
    if (url.includes('xrplcluster')) {
      const node = (Balance, before) => ({ ModifiedNode: { LedgerEntryType: 'AccountRoot', FinalFields: { Account: 'rMe', Balance }, PreviousFields: { Balance: before } } });
      return ok({ result: { transactions: [{ meta: { AffectedNodes: [node('7000000', '2000000')] }, tx: {} }, { meta: { AffectedNodes: [node('6000000', '7000000')] }, tx: {} }] } });
    }
    return { ok: false, status: 500 };
  };
  const history = createHistory({ fetchImpl, pauseMs: 1, waitMs: 500, moralisKey: 'k' });

  const eth = await history({ network: 'ethereum', asset: 'ETH', address: me });
  assert.equal(eth.received, 2.5);
  assert.equal(eth.sent, 1.1); // 1 sent plus 0.1 gas
  assert.equal(eth.partial, null);

  const bsc = await history({ network: 'bsc', asset: 'USDT', address: me });
  assert.deepEqual([bsc.received, bsc.sent, bsc.list.length], [10, 3, 2]);
  assert.equal(await createHistory({ fetchImpl })({ network: 'bsc', asset: 'USDT', address: me }), undefined);

  const xrp = await history({ network: 'xrp', asset: 'XRP', address: 'rMe' });
  assert.deepEqual([xrp.received, xrp.sent], [5, 1]);
});

test('bundled artwork is uploaded once, overrides other coin emojis and replaces the standard ones', async () => {
  const emojis = require('../src/utils/emojis');
  assert.equal(emojis.icon('Like'), '👍');
  emojis.register([{ name: 'Litecoin', id: '1' }]);
  const made = [];
  const client = { application: { emojis: {
    fetch: async () => new Map([['9', { name: 'os_Like', id: '9' }]]),
    create: async ({ name, attachment }) => { assert.ok(attachment.length > 0 && attachment.length < 256_000); made.push(name); return { name, id: '5' }; },
  } } };
  await emojis.uploadArt(client);
  await emojis.uploadArt(client);
  assert.equal(made.length, 11);
  assert.ok(!made.includes('os_Like'));
  assert.equal(emojis.icon('Like'), '<:os_Like:9>');
  assert.equal(emojis.tag('LTC'), '<:os_Litecoin:5> ');
});

test('custom emojis in title names are copied and shown whole', async () => {
  const emojis = require('../src/utils/emojis');
  const made = [];
  const client = { application: { emojis: {
    fetch: async () => new Map(),
    create: async ({ name }) => { made.push(name); return { id: '999999999999999999', name }; },
  } } };
  const download = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) });
  const out = await emojis.adopt(client, '<a:crown:123456789012345678> King', download);
  assert.equal(out, '<a:crown_345678:999999999999999999> King');
  assert.equal(made.length, 1);

  const w = world();
  const id = w.db.prepare("INSERT INTO titles (guild_id, name) VALUES ('g', ?)").run('<:my_crown:123456789012345678> The *King*').lastInsertRowid;
  w.db.prepare("INSERT INTO user_titles VALUES ('g', 'u', ?, 'boss', 0)").run(id);
  const card = text(w.services.cards.profileCard('g', { id: 'u', username: 'u', displayAvatarURL: () => 'a' }));
  assert.ok(card.includes('<:my_crown:123456789012345678> The \\\\*King\\\\*'), card);
});

test('giveaways and drops: requirements, one entry each, ending and rerolling', async () => {
  const w = world();
  const { giveaways } = w.services;
  const posted = [];
  const chat = [];
  const roles = { a: ['vip'], b: ['vip'], c: [] };
  const guild = {
    id: 'g', ownerId: 'boss',
    members: { fetch: async (id) => ({ roles: { cache: new Set(roles[id] ?? []) } }) },
  };
  const channel = {
    guild,
    send: async (p) => { (p.content ? chat : posted).push(p); return { id: 'm1' }; },
    messages: { fetch: async () => ({ edit: async (p) => posted.push(p) }) },
  };
  guild.channels = { fetch: async () => channel };
  const client = { channels: { fetch: async () => channel } };
  const run = createInteractionHandler(w.services);
  const step = async (user, extra, held = roles[user] ?? []) => {
    const x = interaction({
      guildId: 'g', guild, client, channelId: 'c', user: { id: user }, member: { roles: { cache: new Set(held) } }, ...extra,
    });
    await run(x.i);
    return text(x.out);
  };
  const command = (commandName, sub, values = {}) => ({
    commandName, isChatInputCommand: () => true,
    options: { getSubcommand: () => sub, getString: (k) => values[k] ?? null, getInteger: (k) => values[k] ?? null,
      getRole: () => (values.role ? { id: values.role } : null), getChannel: () => null },
  });
  const press = (id) => ({ customId: `gw:enter:${id}`, isButton: () => true });

  assert.match(await step('a', command('gw', 'start', { prize: 'Nitro', duration: '1h' })), /event host/);
  w.services.guildConfig.setStaffRole('g', 'mod', 'boss');
  assert.match(await step('s', command('drop', null, { prize: 'x' }), ['mod']), /event host/); // staff alone cannot
  assert.match(await step('s', command('gw', 'hostrole', { role: 'host' }), ['mod']), /owner or developer/);
  await step('boss', command('gw', 'hostrole', { role: 'host' }));
  assert.match(await step('h', command('gw', 'start', { prize: 'x', duration: 'soon' }), ['host']), /duration like/);
  assert.match(await step('boss', command('gw', 'start', { prize: 'Nitro', duration: 'soon' })), /duration like/);
  assert.match(await step('boss', command('gw', 'start', { prize: 'Nitro', duration: '1h', messages: 2, role: 'vip' })), /posted/);

  assert.match(await step('c', press(1)), /need the <@&vip> role/);
  assert.match(await step('a', press(1)), /You have \*\*0\*\*/);
  await w.say('a', 'one');
  await w.say('a', 'too fast to count');
  assert.match(await step('a', press(1)), /You have \*\*1\*\*/);
  w.db.prepare('UPDATE message_counts SET count = 2').run();
  assert.match(await step('a', press(1)), /Entries:\*\* 1.*You are in/s);
  assert.match(await step('a', press(1)), /already entered/);
  w.db.prepare("INSERT INTO message_counts VALUES ('g', 'b', 5, 0)").run();
  assert.match(await step('b', press(1)), /Entries:\*\* 2.*You are in/s);

  assert.match(await step('boss', command('gw', 'reroll', { giveaway: '1' })), /still running/);
  await step('boss', command('gw', 'end', { giveaway: '1' }));
  assert.equal(chat.length, 1);
  const first = chat[0].allowedMentions.users;
  assert.equal(first.length, 1);
  assert.match(await step('a', press(1)), /has ended/);
  assert.match(await step('boss', command('gw', 'end', { giveaway: '1' })), /already ended/);
  await step('boss', command('gw', 'reroll', { giveaway: '1' }));
  assert.notEqual(chat[1].allowedMentions.users[0], first[0]);
  assert.match(await step('boss', command('gw', 'reroll', { giveaway: '1' })), /Nobody else/);

  assert.match(await step('boss', command('drop', null, { prize: 'Role', winners: 2 })), /Drop \*\*#2\*\* posted/);
  assert.match(await step('a', press(2)), /claimed/);
  assert.match(await step('a', press(2)), /already claimed/);
  await Promise.all([step('b', press(2)), step('c', press(2))]);
  assert.deepEqual(chat.at(-1).allowedMentions.users, ['a', 'b']);
  assert.match(await step('c', press(2)), /been claimed/);

  // The timer ends overdue giveaways.
  await step('boss', command('gw', 'start', { prize: 'Timed', duration: '10s' }));
  await step('c', press(3));
  w.db.prepare('UPDATE giveaways SET ends_at = 1 WHERE id = 3').run();
  await giveaways.endDue(client);
  assert.deepEqual(chat.at(-1).allowedMentions.users, ['c']);
});

const chess = require('../src/modules/games/chess');

test('chess move generation matches the standard counts', () => {
  const count = (s, depth) => (depth === 0 ? 1 : chess.legalMoves(s).reduce((n, m) => n + count(chess.apply(s, m), depth - 1), 0));
  assert.equal(count(chess.start(), 4), 197281);
  assert.equal(count(chess.fromFen('r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0'), 3), 97862);
  assert.equal(count(chess.fromFen('8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0'), 4), 43238);
  assert.equal(count(chess.fromFen('rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1'), 3), 62379);
});

test('chess knows how a game ends', () => {
  assert.equal(chess.outcome(chess.start()), null);
  assert.equal(chess.outcome(chess.fromFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0')), 'stalemate');
  assert.equal(chess.outcome(chess.fromFen('8/8/4k3/8/8/3BK3/8/8 w - - 0')), 'insufficient material');
  assert.equal(chess.outcome(chess.fromFen('8/8/4k3/8/8/3RK3/8/8 w - - 100')), 'fifty-move rule');
  let s = chess.start();
  const play = (from, to) => { s = chess.apply(s, chess.legalMoves(s).find((m) => chess.square(m.from) === from && chess.square(m.to) === to)); };
  for (let i = 0; i < 2; i += 1) { play('g1', 'f3'); play('g8', 'f6'); play('f3', 'g1'); play('f6', 'g8'); }
  assert.equal(chess.outcome(s), 'threefold repetition');
});

function players(w) {
  const ids = ['111111111111111111', '222222222222222222'];
  w.client.users.fetch = async (id) => ({ id, username: id, bot: false });
  const row = (id = 1) => {
    const g = w.db.prepare('SELECT * FROM games WHERE id = ?').get(id);
    return { ...g, data: JSON.parse(g.data) };
  };
  return { ids, row };
}

test('tic tac toe: challenge, turns, outsiders and a win', async () => {
  const w = world();
  const { ids: [a, b], row } = players(w);
  assert.match((await w.say(a, `,ttt <@${a}>`)).replies, /someone else/);
  assert.match((await w.say(a, `,ttt <@${b}>`)).replies, /challenged/);
  assert.match(await w.click('tt:1:accept', a), /Only the person challenged/);
  await w.click('tt:1:accept', b);
  const { first_id: x, second_id: o } = row();
  assert.match(await w.click('tt:1:0', o), /not your turn/);
  assert.match(await w.click('tt:1:0', 'stranger'), /Only the two players/);
  await w.click('tt:1:0', x);
  assert.match(await w.click('tt:1:0', o), /taken/);
  await w.click('tt:1:3', o);
  await w.click('tt:1:1', x);
  await w.click('tt:1:4', o);
  assert.match(await w.click('tt:1:2', x), /wins!/);
  assert.equal(row().status, 'over');
  assert.match(await w.click('tt:1:8', o), /over/);
});

test('chess: pick a piece and a square, play to checkmate', async () => {
  const w = world();
  const { ids: [a, b], row } = players(w);
  await w.say(a, `,chess <@${b}>`);
  const accepted = await w.click('ch:1:accept', b);
  assert.match(accepted, /Pick a piece/);
  assert.match(accepted, /board-1-\d+\.png/);
  const { first_id: white, second_id: black } = row();
  const sq = (name) => 'abcdefgh'.indexOf(name[0]) + (Number(name[1]) - 1) * 8;
  const move = async (who, from, to) => {
    await w.click('ch:1:piece', who, { values: [String(sq(from))] });
    return w.click('ch:1:to0', who, { values: [`${sq(from)}-${sq(to)}`] });
  };
  assert.match(await w.click('ch:1:piece', black, { values: ['52'] }), /not your turn/);
  assert.match(await w.click('ch:1:to0', white, { values: ['0-63'] }), /no longer possible/);
  await move(white, 'f2', 'f3');
  await move(black, 'e7', 'e5');
  await move(white, 'g2', 'g4');
  assert.match(await move(black, 'd8', 'h4'), /Checkmate!/);
  assert.equal(row().status, 'over');
});

test('games: draws, resigning, expiry, limit and decline', async () => {
  const w = world();
  const { ids: [a, b], row } = players(w);
  await w.say(a, `,chess <@${b}>`);
  await w.click('ch:1:accept', b);
  await w.click('ch:1:draw', a);
  assert.match(await w.click('ch:1:draw', a), /already offered/);
  assert.match(await w.click('ch:1:draw', b), /Draw agreed/);
  await w.say(a, `,chess <@${b}>`);
  await w.click('ch:2:accept', b);
  assert.match(await w.click('ch:2:resign', a), /resigned/);
  await w.say(a, `,ttt <@${b}>`);
  assert.match(await w.click('tt:3:decline', b), /declined/);
  await w.say(a, `,ttt <@${b}>`);
  w.db.prepare('UPDATE games SET updated_at = 0 WHERE id = 4').run();
  assert.match(await w.click('tt:4:accept', b), /expired/);
  for (let i = 0; i < 3; i += 1) await w.say(a, `,ttt <@${b}>`);
  assert.match((await w.say(a, `,ttt <@${b}>`)).replies, /already have 3/);
  assert.equal(row(5).status, 'pending');
});
