'use strict';

const {
  StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags,
} = require('discord.js');
const views = require('../network/views');
const { EMOJI } = require('../../utils/ui');
const emojis = require('../../utils/emojis');
const { NETWORKS, TOKENS, MENU, assetOf, labelOf, isLive, addressError, isMemecoin, detectNetwork } = require('./chains');
const { addressUrl, txUrl } = require('./history');

/** Adds the coin emoji to a select option when the bot can find it. */
const withCoin = (option, asset) => {
  const emoji = asset === 'CUSTOM' ? { name: '🌐' } : emojis.coin(asset);
  return emoji ? { ...option, emoji: emoji.id ? { id: emoji.id, name: emoji.name } : { name: emoji.name } } : option;
};
const coinOf = (network) => NETWORKS[network].coin;
const usd = (n) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plain = (text) => views.safe(text ?? '');
const edit = (payload) => ({ ...payload, flags: MessageFlags.IsComponentsV2 });

function createWalletCommands({ wallets, value, history }) {
  const card = (title, blocks, options = {}) => views.card(title, blocks, options);
  const notice = (body) => card('Wallet Vault', [body], { ephemeral: true });
  const menu = (id, placeholder, options) => views.row(
    new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder).addOptions(options),
  );
  const walletOptions = (list) => list.map((w) => withCoin({
    label: labelOf(w).slice(0, 90),
    value: String(w.id),
    description: `${w.label ? `${w.label} · ` : ''}${w.address.slice(0, 8)}…${w.address.slice(-6)}`.slice(0, 100),
  }, w.asset));

  function manager(userId) {
    const saved = wallets.list(userId);
    const rows = [menu('w:add', 'Choose a crypto and network to add', MENU.map((key) => (TOKENS[key]
      ? withCoin({ label: `${key} · choose network`, value: key, description: `Save ${key} on any supported network` }, key)
      : withCoin({ label: NETWORKS[key].name, value: key, description: key === 'custom' ? 'Any other public address' : `${coinOf(key)} on ${NETWORKS[key].name}` }, coinOf(key)))))];
    if (saved.length) rows.push(menu('w:remove', 'Remove a saved wallet', walletOptions(saved)));
    return card('Manage Your Wallets', [
      `Add a network for live balances, or **Custom** for any other public address.\n${EMOJI.warning} **Never enter a seed phrase or private key.**`,
    ], { ephemeral: true, rows });
  }

  function networkPicker(asset) {
    return card(`${emojis.tag(asset)}Add ${asset}`, [`Choose the network that holds your ${emojis.tag(asset)}${asset}.`], {
      ephemeral: true,
      rows: [
        menu('w:token', `Choose a network for ${asset}`, Object.keys(TOKENS[asset]).map((key) => withCoin(
          { label: NETWORKS[key].name, value: `${asset}:${key}`, description: `${asset} on ${NETWORKS[key].name}` }, coinOf(key)))),
        views.row(views.button('w:back', 'Back')),
      ],
    });
  }

  function addModal(network, asset) {
    const input = (id, label, required, placeholder, max) => new ActionRowBuilder().addComponents(
      new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(TextInputStyle.Short)
        .setRequired(required).setPlaceholder(placeholder).setMaxLength(max),
    );
    return new ModalBuilder().setCustomId(`w:save:${asset}:${network}`)
      .setTitle(`Add ${asset} on ${NETWORKS[network].name}`.slice(0, 45))
      .addComponents(
        input('address', 'Public wallet address', true, 'Public address only', 300),
        input('label', 'Label (optional)', false, 'Trading, cold wallet, savings...', 40),
      );
  }

  async function balancesView(userId, hidden) {
    const list = await value(wallets.list(userId));
    if (!list.length) return card('My Balances', ['No wallets yet. Add one with `/setaddy`.']);
    const live = list.filter((w) => w.usd !== null);
    const failed = list.filter((w) => isLive(w) && w.usd === null).length;
    const savedOnly = list.filter((w) => !isLive(w)).length;
    const notes = [`${live.length} live balance(s) included`];
    if (failed) notes.push(`${failed} unavailable right now, not counted`);
    if (savedOnly) notes.push(`${savedOnly} address-only`);
    return card('My Balances', [
      `## ${hidden ? '••••••' : `${usd(live.reduce((sum, w) => sum + w.usd, 0))} USD`}\n-# ${notes.join(' · ')}`,
    ], {
      rows: [
        menu(`w:pick:${userId}:${hidden ? 1 : 0}:${renders += 1}`, 'Select a wallet for details', walletOptions(list).map((option, i) => ({
          ...option,
          description: hidden ? '••••' : list[i].usd !== null ? usd(list[i].usd) : isLive(list[i]) ? 'Balance unavailable' : 'Address only',
        }))),
        views.row(views.button(`w:hide:${userId}:${hidden ? 0 : 1}`, hidden ? 'Show balances' : 'Hide balances', ButtonStyle.Secondary)),
      ],
    });
  }

  function addressCard(wallet, extra = [], options = {}) {
    return card(`${emojis.tag(wallet.asset)}${labelOf(wallet)}`, [
      `${wallet.label ? `**${plain(wallet.label)}**\n` : ''}\`\`\`\n${wallet.address}\n\`\`\``, ...extra,
    ], options);
  }

  const coins = (n) => n.toLocaleString('en-US', { maximumFractionDigits: 8 });

  let renders = 0; // makes menu ids unique, so Discord clears the previous selection
  const latest = new Map(); // per message, the newest click

  /** A slow answer must not overwrite a newer click on the same message. */
  function claim(i) {
    const key = i.message?.id ?? i.id;
    const mine = Symbol('click');
    if (latest.size > 1000) latest.clear();
    latest.set(key, mine);
    return () => latest.get(key) === mine;
  }

  /** Shows a wallet, then updates the card again once the full history has been read. */
  async function showDetail(i, userId, wallet, hidden, current = () => true) {
    const first = await detailView(userId, wallet, hidden);
    if (!current()) return;
    await i.editReply(edit(first.payload));
    if (!first.pending) return;
    await first.pending;
    if (!current()) return;
    const second = await detailView(userId, wallet, hidden);
    if (current()) await i.editReply(edit(second.payload));
  }

  /**
   * One wallet in detail: balance, totals and the last five transfers.
   * A wallet without an id was typed into /bal and is not saved.
   */
  async function detailView(userId, wallet, hidden = false) {
    const [[priced], past] = await Promise.all([value([wallet]), history(wallet)]);
    const { asset, network } = wallet;
    const money = (n) => (hidden ? '••••••' : priced.price === null ? `${coins(n)} ${asset}` : `${usd(n * priced.price)} (${coins(n)} ${asset})`);
    const live = isLive(wallet);

    const facts = [`**Network:** ${NETWORKS[network].name}`];
    facts.push(`**Confirmed Balance:** ${!live ? 'Address only' : priced.amount === null ? 'Unavailable right now' : money(priced.amount)}`);
    if (past?.pending) facts.push(`**Pending:** ${past.pending > 0 ? '+' : '-'}${money(Math.abs(past.pending))}`);
    let footnote = '';
    if (past?.received !== undefined) {
      // Exact when the whole history was read and it adds up to the balance held now.
      const adds = priced.amount !== null && Math.abs(past.received - past.sent - priced.amount) < 1e-6;
      let [got, gave] = ['Total Amount Received', 'Total Amount Sent'];
      if (past.partial) [got, gave] = [`Received (last ${past.partial} transactions)`, `Sent (last ${past.partial} transactions)`];
      else if (!past.exact && !adds) {
        [got, gave] = [`${got} (approx.)`, `${gave} (approx.)`];
        footnote = '\n-# Approximate: the public records do not add up exactly to this balance.';
      }
      facts.push(`**${got}:** ${money(past.received)}`, `**${gave}:** ${money(past.sent)}`);
    } else if (past?.scanning) {
      const { read, of } = past.scanning;
      facts.push(`**Total Received / Sent:** still adding up (${read}${of === null ? '' : ` of ${of}`} transactions read).`);
    } else if (past?.failed) {
      facts.push('**Total Received / Sent:** could not be added up right now. Open this coin again shortly.');
    }
    if (priced.price !== null) facts.push(`**${asset} Price:** ${usd(priced.price)}`);

    let transfers;
    if (past === undefined) transfers = live ? 'Not available for this network. Open the explorer below.' : 'Not tracked for this wallet.';
    else if (past === null) transfers = 'Could not load them right now. Try again in a minute, or open the explorer.';
    else if (!past.list.length && past.scanning) transfers = 'Still loading.';
    else if (!past.list.length) transfers = 'No recent transfers found.';
    else {
      transfers = past.list.map((t) => `${emojis.icon(t.amount > 0 ? 'Plus' : 'Minus')} **${money(Math.abs(t.amount))}** - [View transaction](${txUrl(network, t.hash)})${t.time ? ` · <t:${t.time}:R>` : ' · pending'}`).join('\n');
    }

    const saved = wallet.id !== undefined;
    const flag = hidden ? 1 : 0;
    const buttons = saved ? [views.button(`w:home:${userId}:${flag}`, 'Back')] : [];
    const copyId = saved ? `w:copy:${userId}:${wallet.id}` : `w:addr:${wallet.address}`;
    // Discord limits button ids to 100 characters; very long addresses are copied from the text.
    if (copyId.length <= 100) buttons.push(views.button(copyId, 'Copy Address', ButtonStyle.Primary));
    const url = addressUrl(wallet);
    if (url) buttons.push(new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel('Explorer').setURL(url));
    const payload = card(`${TOKENS[asset] ? asset : NETWORKS[network].name} Balance`, [
      `${wallet.label ? `**${plain(wallet.label)}**\n` : ''}\`${wallet.address}\``,
      facts.join('\n'),
      `**Recent transfers**\n${transfers}${priced.price === null ? '' : "\n-# Dollar values use today's price."}${footnote}`,
    ], {
      emoji: emojis.tag(asset).trim() || EMOJI.logo,
      rows: [
        ...(saved ? [menu(`w:show:${userId}:${flag}:${renders += 1}`, 'Switch wallet',
          walletOptions(wallets.list(userId)).map((o) => ({ ...o, default: o.value === String(wallet.id) })))] : []),
        ...(buttons.length ? [views.row(...buttons)] : []),
      ],
    });
    return { payload, pending: past?.scanning?.done ?? null };
  }

  return {
    setaddy: (i) => i.reply(manager(i.user.id)),

    async mybal(i) {
      await i.deferReply();
      return i.editReply(edit(await balancesView(i.user.id, false)));
    },

    async bal(i) {
      const address = i.options.getString('address', true).trim();
      const token = i.options.getString('coin');
      const network = i.options.getString('network') ?? detectNetwork(address);
      // Errors are private, so a pasted secret is never shown to others.
      if (!network) {
        return i.reply(notice(addressError('custom', address)
          ?? 'I cannot tell which network that is. Pick one in the `network` option.'));
      }
      const problem = addressError(network, address);
      if (problem) return i.reply(notice(problem));
      if (token && !TOKENS[token]?.[network]) return i.reply(notice(`${token} is not supported on ${NETWORKS[network].name}.`));
      await i.deferReply();
      return showDetail(i, i.user.id, { asset: assetOf(network, token), network, address, label: null }, false);
    },

    async addy(i) {
      const wallet = wallets.find(i.user.id, i.options.getString('wallet', true));
      return i.reply(wallet ? addressCard(wallet) : notice('Wallet not found. Add one with `/setaddy`.'));
    },

    autocomplete(i) {
      const typed = i.options.getFocused().toLowerCase();
      return i.respond(walletOptions(wallets.list(i.user.id))
        .map((o) => ({ name: `${o.label} · ${o.description}`.slice(0, 100), value: o.value }))
        .filter((o) => o.name.toLowerCase().includes(typed)).slice(0, 25));
    },

    async component(i, [action, a, b]) {
      if (action === 'back') return i.update(edit(manager(i.user.id)));
      if (action === 'add') {
        const key = i.values[0];
        return TOKENS[key] ? i.update(edit(networkPicker(key))) : i.showModal(addModal(key, assetOf(key)));
      }
      if (action === 'token') {
        const [asset, network] = i.values[0].split(':');
        return i.showModal(addModal(network, asset));
      }
      if (action === 'save') {
        const [asset, network] = [a, b];
        if (!NETWORKS[network] || (asset !== NETWORKS[network].coin && !TOKENS[asset]?.[network])) return i.reply(notice('Unknown network.'));
        const address = i.fields.getTextInputValue('address').trim();
        const problem = addressError(network, address);
        if (problem) return i.reply(notice(problem));
        const label = i.fields.getTextInputValue('label').trim();
        if (isMemecoin(label)) return i.reply(notice('Memecoins are not supported here.'));
        if (!wallets.save(i.user.id, { asset, network, address, label })) return i.reply(notice('You have 25 wallets. Remove one first.'));
        return i.reply(notice(`Saved ${emojis.tag(asset)}**${asset} · ${NETWORKS[network].name}**\n\`${address}\``));
      }
      if (action === 'remove') {
        const done = wallets.remove(i.user.id, i.values[0]);
        return i.update(edit(card('Wallet Vault', [done ? 'Wallet removed.' : 'That wallet is already gone.'], { rows: [views.row(views.button('w:back', 'Back'))] })));
      }
      // Anyone may copy an address shown by /bal.
      if (action === 'addr') return i.reply({ content: a, flags: MessageFlags.Ephemeral });
      // Balance buttons belong to whoever ran /mybal.
      if (i.user.id !== a) return i.reply(notice('These are not your balances. Use `/mybal`.'));
      if (action === 'hide' || action === 'home') {
        const current = claim(i);
        await i.deferUpdate();
        const view = await balancesView(a, b === '1');
        return current() ? i.editReply(edit(view)) : undefined;
      }
      if (action === 'pick' || action === 'show') {
        const wallet = wallets.find(a, i.values[0]);
        if (!wallet) return i.reply(notice('That wallet was removed.'));
        // The details replace the card that was clicked.
        const current = claim(i);
        await i.deferUpdate();
        return showDetail(i, a, wallet, b === '1', current);
      }
      if (action === 'copy') {
        const wallet = wallets.find(a, b);
        // Plain text, so it can be long-pressed and copied on a phone.
        return i.reply(wallet ? { content: wallet.address, flags: MessageFlags.Ephemeral } : notice('That wallet was removed.'));
      }
      return undefined;
    },
  };
}

module.exports = { createWalletCommands };
