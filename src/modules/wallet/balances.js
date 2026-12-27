'use strict';

const { NETWORKS, TOKENS, PRICE_IDS } = require('./chains');

const TTL_MS = 60_000;

/** Balance and price lookups through public, key-free endpoints. null means unavailable, never zero. */
function createBalances({ fetchImpl = fetch } = {}) {
  const cache = new Map();

  async function json(url, body) {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(8000),
      ...(body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).host}`);
    return response.json();
  }

  async function rpc(url, method, params) {
    const data = await json(url, { jsonrpc: '2.0', id: 1, method, params });
    if (data.error || data.result === undefined) throw new Error(`${method} failed`);
    return data.result;
  }

  const scale = (raw, decimals) => Number(BigInt(raw)) / 10 ** decimals;
  const need = (value) => {
    if (value === undefined || value === null) throw new Error('Unexpected response');
    return value;
  };
  const utxo = async (host, address) => {
    const data = await json(`https://${host}/api/address/${address}`);
    return scale(need(data.chain_stats).funded_txo_sum - data.chain_stats.spent_txo_sum, 8);
  };

  const lookups = {
    btc: (w) => utxo('mempool.space', w.address),
    ltc: (w) => utxo('litecoinspace.org', w.address),
    async doge(w) {
      const data = await json(`https://api.blockcypher.com/v1/doge/main/addrs/${w.address}/balance`);
      return scale(need(data.balance), 8);
    },
    async evm(w, token) {
      const { rpc: url } = NETWORKS[w.network];
      if (!token) return scale(await rpc(url, 'eth_getBalance', [w.address, 'latest']), 18);
      const data = `0x70a08231${w.address.slice(2).toLowerCase().padStart(64, '0')}`; // balanceOf
      return scale(await rpc(url, 'eth_call', [{ to: token[0], data }, 'latest']), token[1]);
    },
    async solana(w, token) {
      const url = 'https://api.mainnet-beta.solana.com';
      if (!token) return scale(need((await rpc(url, 'getBalance', [w.address])).value), 9);
      const result = await rpc(url, 'getTokenAccountsByOwner', [w.address, { mint: token[0] }, { encoding: 'jsonParsed' }]);
      return need(result.value).reduce((sum, a) => sum + scale(a.account.data.parsed.info.tokenAmount.amount, token[1]), 0);
    },
    async tron(w, token) {
      const data = await json(`https://api.trongrid.io/v1/accounts/${w.address}`);
      const account = need(data.data)[0];
      if (!account) return 0;
      if (!token) return scale(account.balance ?? 0, 6);
      return scale((account.trc20 ?? []).find((entry) => entry[token[0]])?.[token[0]] ?? 0, token[1]);
    },
    async xrp(w) {
      const data = await json('https://xrplcluster.com', {
        method: 'account_info', params: [{ account: w.address, ledger_index: 'validated' }],
      });
      if (data.result?.error === 'actNotFound') return 0;
      return scale(need(data.result?.account_data?.Balance), 6);
    },
  };

  async function cached(key, work) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
    try {
      const value = await work();
      if (cache.size > 2000) cache.clear();
      cache.set(key, { value, at: Date.now() });
      return value;
    } catch (error) {
      console.warn(`Wallet lookup failed: ${error.message}`);
      return null;
    }
  }

  const amount = (w) => {
    const { kind, coin } = NETWORKS[w.network];
    if (!kind) return Promise.resolve(null);
    const token = w.asset === coin ? null : TOKENS[w.asset]?.[w.network];
    return cached(`${w.network}:${w.asset}:${w.address}`, () => lookups[kind](w, token));
  };

  const prices = () => cached('prices', () => json(
    `https://api.coingecko.com/api/v3/simple/price?ids=${Object.values(PRICE_IDS).join(',')}&vs_currencies=usd`,
  ));

  /** Adds amount and usd to each wallet. */
  return async function value(wallets) {
    const table = await prices();
    return Promise.all(wallets.map(async (w) => {
      const units = await amount(w);
      const price = table?.[PRICE_IDS[w.asset]]?.usd;
      return { ...w, amount: units, usd: units !== null && price !== undefined ? units * price : null };
    }));
  };
}

module.exports = { createBalances };
