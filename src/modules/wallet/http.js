'use strict';

/** JSON and JSON-RPC requests shared by the balance and history lookups. */
function createHttp(fetchImpl) {
  async function json(url, body, timeout = 8000, headers = {}) {
    const response = await fetchImpl(url, {
      signal: AbortSignal.timeout(timeout),
      headers: { ...(body && { 'content-type': 'application/json' }), ...headers },
      ...(body && { method: 'POST', body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} from ${new URL(url).host}`);
    return response.json();
  }

  async function rpc(url, method, params) {
    const data = await json(url, { jsonrpc: '2.0', id: 1, method, params });
    if (data.error || data.result === undefined) throw new Error(`${method} failed`);
    return data.result;
  }

  return { json, rpc };
}

const scale = (raw, decimals) => Number(BigInt(raw)) / 10 ** decimals;

module.exports = { createHttp, scale };
