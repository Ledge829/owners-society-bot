'use strict';

const {
  StringSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ButtonStyle, MessageFlags,
} = require('discord.js');
const views = require('../network/views');
const { EMOJI } = require('../../utils/ui');
const emojis = require('../../utils/emojis');
const { NETWORKS, TOKENS, MENU, assetOf, labelOf, isLive, addressError, isMemecoin } = require('./chains');

/** Adds the coin emoji to a select option when the bot can find it. */
const withCoin = (option, asset) => {
  const emoji = asset === 'CUSTOM' ? { name: '🌐' } : emojis.coin(asset);
  return emoji ? { ...option, emoji: emoji.id ? { id: emoji.id, name: emoji.name } : { name: emoji.name } } : option;
};
const coinOf = (network) => NETWORKS[network].coin;
const usd = (n) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plain = (text) => views.safe(text ?? '');
const edit = (payload) => ({ ...payload, flags: MessageFlags.IsComponentsV2 });

function createWalletCommands({ wallets, value }) {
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
        menu(`w:pick:${userId}:${hidden ? 1 : 0}`, 'Select a wallet for details', walletOptions(list).map((option, i) => ({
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

  return {
    setaddy: (i) => i.reply(manager(i.user.id)),

    async mybal(i) {
      await i.deferReply();
      return i.editReply(edit(await balancesView(i.user.id, false)));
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
      // Balance buttons belong to whoever ran /mybal.
      if (i.user.id !== a) return i.reply(notice('These are not your balances. Use `/mybal`.'));
      if (action === 'hide') {
        await i.deferUpdate();
        return i.editReply(edit(await balancesView(a, b === '1')));
      }
      if (action === 'pick') {
        const wallet = wallets.find(a, i.values[0]);
        if (!wallet) return i.reply(notice('That wallet was removed.'));
        await i.deferReply({ flags: MessageFlags.Ephemeral });
        const [priced] = await value([wallet]);
        const balance = !isLive(wallet) ? 'Address only, no live balance.'
          : priced.amount === null ? 'Balance unavailable right now.'
            : `**${priced.amount.toLocaleString('en-US', { maximumFractionDigits: 8 })} ${wallet.asset}** ${emojis.tag(wallet.asset).trim()}${priced.usd === null ? '' : ` · ${usd(priced.usd)}`}`;
        return i.editReply(edit(addressCard(wallet, [balance])));
      }
      return undefined;
    },
  };
}

module.exports = { createWalletCommands };
