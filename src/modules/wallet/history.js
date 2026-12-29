'use strict';

// Recent transfers from free, key-free public APIs. Amounts are signed: + received, - sent.
const { NETWORKS, TOKENS } = require('./chains');
const { createHttp, scale } = require('./http');

const SHOWN = 5;
const TTL_MS = 60_000;
const MAX_PAGES = 400; // Bitcoin and Litecoin: up to 10,000 transactions
const WAIT_MS = 4000; // how long a click waits for totals before showing the card without them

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

function createHistory({ fetchImpl = fetch, waitMs = WAIT_MS, pauseMs = 1000, moralisKey = null } = {}) {
  const { json, rpc } = createHttp(fetchImpl);
  const cache = new Map();

  const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const ledgers = new Map(); // confirmed transactions per address, kept while the bot runs

  /** These APIs are slow and drop requests, so try a few times before giving up. */
  async function patient(url, body, headers) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const data = await json(url, body, 15_000, headers);
        if (data?.error && body) throw new Error(`${body.method} failed`);
        return data;
      } catch (error) {
        if (attempt >= 4) throw error;
        await sleep(pauseMs * attempt);
      }
    }
  }

  /**
   * Reads confirmed transactions until the ledger holds all of them. It keeps what it has read,
   * so a failed run carries on from the same place next time.
   */
  async function fill(ledger, base, mine, count) {
    let restarted = !ledger.cursor;
    for (let page = 0; page < MAX_PAGES && ledger.nets.size < count; page += 1) {
      const txs = await patient(`${base}/chain${ledger.cursor ? `/${ledger.cursor}` : ''}`);
      let fresh = 0;
      for (const tx of txs) {
        if (!ledger.nets.has(tx.txid)) fresh += 1;
        ledger.nets.set(tx.txid, net(tx, mine));
      }
      ledger.cursor = txs.at(-1)?.txid ?? null;
      // Reached the end (or known ground) while short: newer transactions are at the top.
      if (!txs.length || (!fresh && !restarted)) {
        if (restarted) break;
        restarted = true;
        ledger.cursor = null;
      }
    }
    if (ledger.nets.size >= count) ledger.cursor = null;
  }

  /** What one transaction did to this address. Change sent back to itself cancels out. */
  function net(tx, mine) {
    const sum = (list) => list.reduce((n, o) => (o?.scriptpubkey_address === mine ? n + o.value : n), 0);
    return sum(tx.vout) - sum(tx.vin.map((v) => v.prevout));
  }

  /** Exact lifetime totals, or null while the history has not been fully read. */
  function totals(ledger, chain) {
    if (ledger.nets.size !== chain.tx_count) return null;
    let received = 0;
    let sent = 0;
    for (const units of ledger.nets.values()) {
      if (units > 0) received += units;
      else sent -= units;
    }
    // Check against the chain: what came in minus what went out must be the balance.
    if (received - sent !== chain.funded_txo_sum - chain.spent_txo_sum) return null;
    return { received: received / 1e8, sent: sent / 1e8 };
  }

  async function utxo(host, w) {
    const lower = w.address.toLowerCase();
    const mine = lower.startsWith('bc1') || lower.startsWith('ltc1') ? lower : w.address;
    const url = `https://${host}/api/address/${w.address}`;
    const [stats, recent] = await Promise.all([patient(url), patient(`${url}/txs`)]);
    const chain = stats.chain_stats;

    const key = `${host}:${mine}`;
    if (!ledgers.has(key)) {
      if (ledgers.size >= 500) ledgers.clear();
      ledgers.set(key, { nets: new Map(), cursor: null, running: null });
    }
    const ledger = ledgers.get(key);
    ledger.running ??= fill(ledger, `${url}/txs`, mine, chain.tx_count)
      .catch((error) => console.warn(`History scan stopped at ${ledger.nets.size}/${chain.tx_count}: ${error.message}`))
      .finally(() => { ledger.running = null; });
    const { running } = ledger;
    await Promise.race([running, sleep(waitMs)]);

    const found = totals(ledger, chain);
    return {
      ...(found ?? {}),
      exact: Boolean(found), // already checked against the chain
      partial: null,
      // Set while totals are unknown: progress so far, and a promise for the finished scan.
      scanning: found ? null : { read: ledger.nets.size, of: chain.tx_count, done: running },
      pending: ((stats.mempool_stats?.funded_txo_sum ?? 0) - (stats.mempool_stats?.spent_txo_sum ?? 0)) / 1e8,
      list: recent.map((tx) => ({ hash: tx.txid, time: tx.status?.block_time ?? null, amount: net(tx, mine) / 1e8 })),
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

  // ----- Lifetime totals for the other chains -----

  /** Adds signed raw amounts (BigInt) and converts them once, so nothing is lost to rounding. */
  function sum(deltas, decimals, partial = null) {
    let received = 0n;
    let sent = 0n;
    for (const d of deltas) {
      if (d > 0n) received += d;
      else sent -= d;
    }
    return { received: scale(received, decimals), sent: scale(sent, decimals), partial };
  }

  const EVM_PAGE = 1000;
  async function evmRows(w, query) {
    const rows = [];
    for (let page = 1; page <= 10; page += 1) {
      const data = await patient(`${EVM_APIS[w.network]}?module=account&${query}&address=${w.address}&page=${page}&offset=${EVM_PAGE}&sort=desc`);
      if (!Array.isArray(data.result)) throw new Error('No transaction list');
      rows.push(...data.result);
      if (data.result.length < EVM_PAGE) return { rows, complete: true };
    }
    return { rows, complete: false };
  }

  async function evmTotals(w, token) {
    const me = w.address.toLowerCase();
    const move = (tx) => {
      const value = BigInt(tx.value || 0);
      const to = tx.to?.toLowerCase();
      const from = tx.from?.toLowerCase();
      if (to === from) return 0n;
      return to === me ? value : from === me ? -value : 0n;
    };
    if (token) {
      const { rows, complete } = await evmRows(w, `action=tokentx&contractaddress=${token[0]}`);
      return sum(rows.map(move), token[1], complete ? null : rows.length);
    }
    const outer = await evmRows(w, 'action=txlist');
    const inner = await evmRows(w, 'action=txlistinternal'); // coins sent by contracts
    const deltas = [];
    for (const tx of outer.rows) {
      if (tx.isError !== '1') deltas.push(move(tx));
      // Gas is paid by the sender even when a transaction fails.
      if (tx.from?.toLowerCase() === me) deltas.push(-BigInt(tx.gasUsed || 0) * BigInt(tx.gasPrice || 0));
    }
    for (const tx of inner.rows) if (tx.isError !== '1') deltas.push(move(tx));
    return sum(deltas, 18, outer.complete && inner.complete ? null : outer.rows.length);
  }

  async function tronTotals(w, token, progress) {
    const base = `https://api.trongrid.io/v1/accounts/${w.address}/transactions`;
    let url = token
      ? `${base}/trc20?limit=200&only_confirmed=true&contract_address=${token[0]}`
      : `${base}?limit=200&only_confirmed=true`;
    const me = tronHex(w.address);
    const deltas = [];
    let read = 0;
    for (let page = 0; page < 50 && url; page += 1) {
      const data = await patient(url);
      for (const tx of data.data) {
        if (token) {
          // The same feed lists approvals, which move nothing.
          if (tx.type !== 'Approval' && tx.from !== tx.to) deltas.push(BigInt(tx.value) * (tx.to === w.address ? 1n : -1n));
          continue;
        }
        const contract = tx.raw_data?.contract?.[0];
        const value = contract?.parameter?.value ?? {};
        if (value.owner_address === me) deltas.push(-BigInt(tx.ret?.[0]?.fee ?? 0));
        if (contract?.type !== 'TransferContract' || tx.ret?.[0]?.contractRet !== 'SUCCESS') continue;
        if (value.to_address === value.owner_address) continue;
        deltas.push(BigInt(value.amount) * (value.to_address === me ? 1n : -1n));
      }
      read += data.data.length;
      progress(read);
      const next = data.meta?.links?.next;
      url = next?.startsWith('https://api.trongrid.io/') ? next : null;
    }
    return sum(deltas, token ? token[1] : 6, url ? read : null);
  }

  /** Uses the ledger's own balance changes, so fees and every payment type are included. */
  async function xrpTotals(w, progress) {
    const deltas = [];
    let marker;
    let read = 0;
    for (let page = 0; page < 50; page += 1) {
      const data = await patient('https://xrplcluster.com', {
        method: 'account_tx', params: [{ account: w.address, limit: 200, ledger_index_min: -1, ...(marker && { marker }) }],
      });
      if (data.result?.error === 'actNotFound') break;
      if (!Array.isArray(data.result?.transactions)) throw new Error('No transaction list');
      for (const entry of data.result.transactions) {
        for (const node of entry.meta?.AffectedNodes ?? []) {
          const [change, detail] = Object.entries(node)[0];
          if (detail.LedgerEntryType !== 'AccountRoot') continue;
          const fields = detail.FinalFields ?? detail.NewFields ?? {};
          if (fields.Account !== w.address) continue;
          if (change === 'CreatedNode') deltas.push(BigInt(fields.Balance ?? 0));
          else if (change === 'DeletedNode') deltas.push(-BigInt(detail.PreviousFields?.Balance ?? 0));
          else if (detail.PreviousFields?.Balance !== undefined) {
            deltas.push(BigInt(fields.Balance) - BigInt(detail.PreviousFields.Balance));
          }
        }
      }
      read += data.result.transactions.length;
      progress(read);
      marker = data.result.marker;
      if (!marker) break;
    }
    return sum(deltas, 6, marker ? read : null);
  }

  const SOLANA_MAX = 200; // one request per transaction, so the public RPC limits how far back we go
  const solanaSeen = new Map(); // signature results never change

  async function solanaTotals(w, token, progress) {
    const url = 'https://api.mainnet-beta.solana.com';
    const ask = async (method, params) => (await patient(url, { jsonrpc: '2.0', id: 1, method, params })).result;
    let accounts = [w.address];
    if (token) {
      const owned = await ask('getTokenAccountsByOwner', [w.address, { mint: token[0] }, { encoding: 'jsonParsed' }]);
      accounts = owned.value.map((a) => a.pubkey);
    }
    const signatures = [];
    for (const account of accounts) {
      signatures.push(...await ask('getSignaturesForAddress', [account, { limit: SOLANA_MAX + 1 }]));
    }
    // One transaction can touch two token accounts; count it once.
    const unique = [...new Map(signatures.map((x) => [x.signature, x])).values()]
      .sort((a, b) => (b.blockTime ?? 0) - (a.blockTime ?? 0));
    const wanted = unique.slice(0, SOLANA_MAX);
    const held = (list) => (list ?? []).filter((b) => b.owner === w.address && b.mint === token[0])
      .reduce((n, b) => n + BigInt(b.uiTokenAmount.amount), 0n);
    const deltas = [];
    for (const [n, { signature, err }] of wanted.entries()) {
      const key = `${w.address}:${token?.[0] ?? 'SOL'}:${signature}`;
      if (!solanaSeen.has(key)) {
        const tx = await ask('getTransaction', [signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0 }]);
        if (!tx?.meta) throw new Error('A transaction is missing');
        let delta = 0n;
        if (token) {
          if (!err) delta = held(tx.meta.postTokenBalances) - held(tx.meta.preTokenBalances);
        } else {
          // Failed transactions still cost a fee, which shows in the balance change.
          const at = tx.transaction.message.accountKeys.findIndex((k) => (k.pubkey ?? k) === w.address);
          if (at >= 0) delta = BigInt(tx.meta.postBalances[at]) - BigInt(tx.meta.preBalances[at]);
        }
        if (solanaSeen.size > 20_000) solanaSeen.clear();
        solanaSeen.set(key, delta);
        await sleep(pauseMs * 0.3);
      }
      deltas.push(solanaSeen.get(key));
      progress(n + 1);
    }
    return sum(deltas, token ? token[1] : 9, unique.length > SOLANA_MAX ? wanted.length : null);
  }

  /** BNB Smart Chain tokens have no key-free history, so this needs a free Moralis key. */
  async function bscTotals(w, token, progress) {
    const me = w.address.toLowerCase();
    const rows = [];
    let cursor = null;
    for (let page = 0; page < 100; page += 1) {
      const query = `chain=bsc&order=DESC&limit=100&contract_addresses%5B0%5D=${token[0]}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
      const data = await patient(`https://deep-index.moralis.io/api/v2.2/${w.address}/erc20/transfers?${query}`, undefined, { 'X-API-Key': moralisKey });
      if (!Array.isArray(data.result)) throw new Error('No transaction list');
      rows.push(...data.result);
      progress(rows.length);
      cursor = data.cursor;
      if (!cursor) break;
    }
    const delta = (tx) => {
      const [from, to] = [tx.from_address?.toLowerCase(), tx.to_address?.toLowerCase()];
      return from === to ? 0n : BigInt(tx.value) * (to === me ? 1n : -1n);
    };
    return {
      ...sum(rows.map(delta), token[1], cursor ? rows.length : null),
      list: rows.map((tx) => ({
        hash: tx.transaction_hash,
        time: Math.floor(Date.parse(tx.block_timestamp) / 1000) || null,
        amount: scale(delta(tx), token[1]),
      })),
    };
  }

  const jobs = new Map();

  /** Runs a slow scan in the background and waits a short while for it. */
  async function lifetime(key, scan) {
    let job = jobs.get(key);
    if (!job || (job.result && Date.now() - job.at > TTL_MS)) {
      if (jobs.size >= 500) jobs.clear();
      job = { read: 0, result: null, running: null, at: 0 };
      jobs.set(key, job);
    }
    if (!job.result) {
      job.running ??= scan((n) => { job.read = n; })
        .then((result) => { job.result = result; job.at = Date.now(); })
        .catch((error) => console.warn(`Totals scan failed: ${error.message}`))
        .finally(() => { job.running = null; });
      await Promise.race([job.running, sleep(waitMs)]);
    }
    if (job.result) return { ...job.result, scanning: null };
    return job.running ? { scanning: { read: job.read, of: null, done: job.running } } : { failed: true };
  }

  function scanner(w, token) {
    const { kind } = NETWORKS[w.network];
    if (kind === 'evm' && EVM_APIS[w.network]) return () => evmTotals(w, token);
    if (w.network === 'bsc' && token && moralisKey) return (progress) => bscTotals(w, token, progress);
    if (kind === 'tron') return (progress) => tronTotals(w, token, progress);
    if (kind === 'xrp') return (progress) => xrpTotals(w, progress);
    if (kind === 'solana') return (progress) => solanaTotals(w, token, progress);
    return null;
  }

  function lookup(w) {
    const { kind, coin } = NETWORKS[w.network];
    const token = w.asset === coin ? null : TOKENS[w.asset]?.[w.network];
    if (kind === 'btc') return () => utxo('mempool.space', w);
    if (kind === 'ltc') return () => utxo('litecoinspace.org', w);
    // Listed by the totals scan instead.
    if (w.network === 'bsc' && token && moralisKey) return async () => ({ list: [] });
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
      const token = w.asset === NETWORKS[w.network].coin ? null : TOKENS[w.asset]?.[w.network];
      const scan = scanner(w, token);
      const found = await work();
      if (scan) {
        const whole = await lifetime(key, scan);
        Object.assign(found, whole, { list: whole.list ?? found.list });
      }
      const value = { ...found, list: found.list.filter((t) => t.amount !== 0).slice(0, SHOWN) };
      if (cache.size > 2000) cache.clear();
      if (!value.scanning && !value.failed) cache.set(key, { value, at: Date.now() });
      return value;
    } catch (error) {
      console.warn(`History lookup failed (${w.network}): ${error.message}`);
      return null;
    }
  };
}

module.exports = { createHistory, addressUrl, txUrl, tronHex };
