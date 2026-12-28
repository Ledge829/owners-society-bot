'use strict';

// Recent transfers from free, key-free public APIs. Amounts are signed: + received, - sent.
const { NETWORKS, TOKENS } = require('./chains');
const { createHttp, scale } = require('./http');

const SHOWN = 5;
const TTL_MS = 60_000;
const MAX_PAGES = 40; // Bitcoin and Litecoin: up to about 1000 transactions

/** Etherscan-compatible endpoints that need no key. Chains not listed only get an explorer link. */
const EVM_APIS = {
  ethereum: 'https://eth.blockscout.com/api',
  base: 'https://base.blockscout.com/api',
  arbitrum: 'https://arbitrum.blockscout.com/api',
  optimism: 'https://optimism.blockscout.com/api',
  polygon: 'https://polygon.blockscout.com/api',
  avalanche: 'https://api.routescan.io/v2/network/mainnet/evm/43114/etherscan/api',
};

/** [address page, transaction page] */
const EXPLORERS = {
  bitcoin: ['https://mempool.space/address/', 'https://mempool.space/tx/'],
  litecoin: ['https://litecoinspace.org/address/', 'https://litecoinspace.org/tx/'],
  ethereum: ['https://etherscan.io/address/', 'https://etherscan.io/tx/'],
  bsc: ['https://bscscan.com/address/', 'https://bscscan.com/tx/'],
  base: ['https://basescan.org/address/', 'https://basescan.org/tx/'],
  arbitrum: ['https://arbiscan.io/address/', 'https://arbiscan.io/tx/'],
  optimism: ['https://optimistic.etherscan.io/address/', 'https://optimistic.etherscan.io/tx/'],
  polygon: ['https://polygonscan.com/address/', 'https://polygonscan.com/tx/'],
  avalanche: ['https://snowtrace.io/address/', 'https://snowtrace.io/tx/'],
  hyperliquid: ['https://hyperevmscan.io/address/', 'https://hyperevmscan.io/tx/'],
  solana: ['https://solscan.io/account/', 'https://solscan.io/tx/'],
  tron: ['https://tronscan.org/#/address/', 'https://tronscan.org/#/transaction/'],
  xrp: ['https://xrpscan.com/account/', 'https://xrpscan.com/tx/'],
  zcash: ['https://blockchair.com/zcash/address/', 'https://blockchair.com/zcash/transaction/'],
  sui: ['https://suiscan.xyz/mainnet/account/', 'https://suiscan.xyz/mainnet/tx/'],
};

const addressUrl = (w) => (EXPLORERS[w.network] ? `${EXPLORERS[w.network][0]}${encodeURIComponent(w.address)}` : null);
const txUrl = (network, hash) => `${EXPLORERS[network][1]}${encodeURIComponent(hash)}`;

/** Tron APIs report addresses as hex; wallets are saved as base58. */
function tronHex(address) {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n = 0n;
  for (const char of address) n = n * 58n + BigInt(alphabet.indexOf(char));
  return n.toString(16).padStart(50, '0').slice(0, 42);
}

function createHistory({ fetchImpl = fetch } = {}) {
  const { json, rpc } = createHttp(fetchImpl);
  const cache = new Map();

  /** Every transaction of a Bitcoin or Litecoin address, newest first, page by page. */
  async function allTransactions(host, address, confirmedCount) {
    const base = `https://${host}/api/address/${address}/txs`;
    const txs = await json(base);
    const seen = new Set(txs.map((tx) => tx.txid));
    const confirmed = () => txs.filter((tx) => tx.status?.confirmed);
    for (let page = 1; page < MAX_PAGES && confirmed().length < confirmedCount; page += 1) {
      const last = confirmed().at(-1);
      if (!last) break;
      let next;
      try {
        next = await json(`${base}/chain/${last.txid}`);
      } catch (error) {
        console.warn(`History page failed: ${error.message}`);
        break;
      }
      const fresh = next.filter((tx) => !seen.has(tx.txid));
      if (!fresh.length) break;
      for (const tx of fresh) seen.add(tx.txid);
      txs.push(...fresh);
    }
    return txs;
  }

  async function utxo(host, w) {
    const lower = w.address.toLowerCase();
    const mine = lower.startsWith('bc1') || lower.startsWith('ltc1') ? lower : w.address;
    const stats = await json(`https://${host}/api/address/${w.address}`);
    const txs = await allTransactions(host, w.address, stats.chain_stats.tx_count);
    const sum = (list) => list.reduce((n, o) => (o?.scriptpubkey_address === mine ? n + o.value : n), 0);
    // Net per transaction: change coming back to the same address is not money received.
    const nets = txs.map((tx) => ({
      hash: tx.txid,
      time: tx.status?.block_time ?? null,
      confirmed: Boolean(tx.status?.confirmed),
      units: sum(tx.vout) - sum(tx.vin.map((v) => v.prevout)),
    }));
    const done = nets.filter((t) => t.confirmed);
    const total = (sign) => done.reduce((n, t) => (Math.sign(t.units) === sign ? n + Math.abs(t.units) : n), 0) / 1e8;
    return {
      received: total(1),
      sent: total(-1),
      // null when every transaction was read; otherwise how many the totals cover.
      partial: done.length >= stats.chain_stats.tx_count ? null : done.length,
      pending: ((stats.mempool_stats?.funded_txo_sum ?? 0) - (stats.mempool_stats?.spent_txo_sum ?? 0)) / 1e8,
      list: nets.map((t) => ({ hash: t.hash, time: t.time, amount: t.units / 1e8 })),
    };
  }

  async function evm(w, token) {
    const query = token ? `action=tokentx&contractaddress=${token[0]}` : 'action=txlist';
    const data = await json(`${EVM_APIS[w.network]}?module=account&${query}&address=${w.address}&page=1&offset=25&sort=desc`);
    if (!Array.isArray(data.result)) throw new Error('No transaction list');
    const me = w.address.toLowerCase();
    return {
      list: data.result
        .filter((tx) => tx.isError !== '1' && tx.from?.toLowerCase() !== tx.to?.toLowerCase())
        .map((tx) => ({
          hash: tx.hash,
          time: Number(tx.timeStamp),
          amount: scale(tx.value, token ? token[1] : 18) * (tx.to?.toLowerCase() === me ? 1 : -1),
        })),
    };
  }

  async function solana(w, token) {
    const url = 'https://api.mainnet-beta.solana.com';
    let accounts = [w.address];
    if (token) {
      const owned = await rpc(url, 'getTokenAccountsByOwner', [w.address, { mint: token[0] }, { encoding: 'jsonParsed' }]);
      accounts = owned.value.map((a) => a.pubkey).slice(0, 2);
    }
    const signatures = [];
    for (const account of accounts) {
      signatures.push(...await rpc(url, 'getSignaturesForAddress', [account, { limit: 10 }]));
    }
    signatures.sort((a, b) => (b.blockTime ?? 0) - (a.blockTime ?? 0));

    const tokens = (list) => (list ?? []).filter((b) => b.owner === w.address && b.mint === token[0])
      .reduce((n, b) => n + scale(b.uiTokenAmount.amount, token[1]), 0);
    const list = [];
    for (const { signature, blockTime, err } of signatures) {
      if (list.length >= SHOWN) break;
      if (err) continue;
      let tx;
      try {
        tx = await rpc(url, 'getTransaction', [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]);
      } catch (error) {
        if (list.length) break; // rate limited part way: show what we have
        throw error;
      }
      if (!tx?.meta) continue;
      let amount;
      if (token) amount = tokens(tx.meta.postTokenBalances) - tokens(tx.meta.preTokenBalances);
      else {
        const at = tx.transaction.message.accountKeys.findIndex((k) => (k.pubkey ?? k) === w.address);
        if (at < 0) continue;
        amount = (tx.meta.postBalances[at] - tx.meta.preBalances[at]) / 1e9;
      }
      if (amount) list.push({ hash: signature, time: blockTime, amount });
    }
    return { list };
  }

  async function tron(w, token) {
    const base = `https://api.trongrid.io/v1/accounts/${w.address}/transactions`;
    if (token) {
      const data = await json(`${base}/trc20?limit=20&only_confirmed=true&contract_address=${token[0]}`);
      return {
        list: data.data.map((tx) => ({
          hash: tx.transaction_id,
          time: Math.floor(tx.block_timestamp / 1000),
          amount: scale(tx.value, token[1]) * (tx.to === w.address ? 1 : -1),
        })),
      };
    }
    const data = await json(`${base}?limit=30&only_confirmed=true`);
    const me = tronHex(w.address);
    return {
      list: data.data.flatMap((tx) => {
        const contract = tx.raw_data?.contract?.[0];
        if (contract?.type !== 'TransferContract' || tx.ret?.[0]?.contractRet !== 'SUCCESS') return [];
        const { amount, to_address: to } = contract.parameter.value;
        return [{ hash: tx.txID, time: Math.floor(tx.block_timestamp / 1000), amount: (amount / 1e6) * (to === me ? 1 : -1) }];
      }),
    };
  }

  async function xrp(w) {
    const data = await json('https://xrplcluster.com', {
      method: 'account_tx', params: [{ account: w.address, limit: 20, ledger_index_min: -1 }],
    });
    if (data.result?.error === 'actNotFound') return { list: [] };
    if (!Array.isArray(data.result?.transactions)) throw new Error('No transaction list');
    return {
      list: data.result.transactions.flatMap((entry) => {
        const tx = entry.tx_json ?? entry.tx ?? {};
        const drops = entry.meta?.delivered_amount;
        // Only XRP payments: other currencies arrive as objects, not strings.
        if (tx.TransactionType !== 'Payment' || entry.meta?.TransactionResult !== 'tesSUCCESS' || typeof drops !== 'string') return [];
        return [{
          hash: entry.hash ?? tx.hash,
          time: tx.date ? tx.date + 946_684_800 : null,
          amount: scale(drops, 6) * (tx.Destination === w.address ? 1 : -1),
        }];
      }),
    };
  }

  function lookup(w) {
    const { kind, coin } = NETWORKS[w.network];
    const token = w.asset === coin ? null : TOKENS[w.asset]?.[w.network];
    if (kind === 'btc') return () => utxo('mempool.space', w);
    if (kind === 'ltc') return () => utxo('litecoinspace.org', w);
    if (kind === 'evm') return EVM_APIS[w.network] ? () => evm(w, token) : null;
    if (kind === 'solana') return () => solana(w, token);
    if (kind === 'tron') return () => tron(w, token);
    if (kind === 'xrp') return () => xrp(w);
    return null;
  }

  /** undefined: not offered for this network. null: could not be loaded. */
  return async function history(w) {
    const work = lookup(w);
    if (!work) return undefined;
    const key = `${w.network}:${w.asset}:${w.address}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
    try {
      const found = await work();
      const value = { ...found, list: found.list.filter((t) => t.amount !== 0).slice(0, SHOWN) };
      if (cache.size > 2000) cache.clear();
      cache.set(key, { value, at: Date.now() });
      return value;
    } catch (error) {
      console.warn(`History lookup failed (${w.network}): ${error.message}`);
      return null;
    }
  };
}

module.exports = { createHistory, addressUrl, txUrl, tronHex };
