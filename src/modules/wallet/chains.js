'use strict';

const BASE58 = '[1-9A-HJ-NP-Za-km-z]';
const ADDRESS = {
  evm: /^0x[0-9a-fA-F]{40}$/,
  btc: new RegExp(`^(bc1[a-z0-9]{11,71}|[13]${BASE58}{25,34})$`),
  ltc: new RegExp(`^(ltc1[a-z0-9]{11,71}|[LM3]${BASE58}{26,33})$`),
  solana: new RegExp(`^${BASE58}{32,44}$`),
  tron: new RegExp(`^T${BASE58}{33}$`),
  xrp: new RegExp(`^r${BASE58}{24,34}$`),
  zcash: new RegExp(`^(t[13]${BASE58}{33}|(zs1|u1)[a-z0-9]{50,300})$`),
  sui: /^0x[0-9a-fA-F]{64}$/,
  custom: /^[A-Za-z0-9:_.-]{10,150}$/,
};

/** kind picks the balance lookup; a network without one is saved only. */
const NETWORKS = {
  litecoin: { name: 'Litecoin', kind: 'ltc', address: 'ltc', coin: 'LTC' },
  bsc: { name: 'BNB Smart Chain', kind: 'evm', address: 'evm', coin: 'BNB', rpc: 'https://bsc-rpc.publicnode.com' },
  solana: { name: 'Solana', kind: 'solana', address: 'solana', coin: 'SOL' },
  ethereum: { name: 'Ethereum', kind: 'evm', address: 'evm', coin: 'ETH', rpc: 'https://ethereum-rpc.publicnode.com' },
  bitcoin: { name: 'Bitcoin', kind: 'btc', address: 'btc', coin: 'BTC' },
  zcash: { name: 'Zcash', kind: null, address: 'zcash', coin: 'ZEC' },
  sui: { name: 'Sui', kind: null, address: 'sui', coin: 'SUI' },
  hyperliquid: { name: 'Hyperliquid', kind: 'evm', address: 'evm', coin: 'HYPE', rpc: 'https://rpc.hyperliquid.xyz/evm' },
  xrp: { name: 'XRP Ledger', kind: 'xrp', address: 'xrp', coin: 'XRP' },
  tron: { name: 'Tron', kind: 'tron', address: 'tron', coin: 'TRX' },
  base: { name: 'Base', kind: 'evm', address: 'evm', coin: 'ETH', rpc: 'https://base-rpc.publicnode.com' },
  arbitrum: { name: 'Arbitrum One', kind: 'evm', address: 'evm', coin: 'ETH', rpc: 'https://arbitrum-one-rpc.publicnode.com' },
  polygon: { name: 'Polygon', kind: 'evm', address: 'evm', coin: 'POL', rpc: 'https://polygon-bor-rpc.publicnode.com' },
  avalanche: { name: 'Avalanche C-Chain', kind: 'evm', address: 'evm', coin: 'AVAX', rpc: 'https://avalanche-c-chain-rpc.publicnode.com' },
  optimism: { name: 'Optimism', kind: 'evm', address: 'evm', coin: 'ETH', rpc: 'https://optimism-rpc.publicnode.com' },
  custom: { name: 'Custom', kind: null, address: 'custom', coin: 'CUSTOM' },
};

/** [contract or mint, decimals] */
const TOKENS = {
  USDT: {
    bsc: ['0x55d398326f99059fF775485246999027B3197955', 18],
    solana: ['Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', 6],
    ethereum: ['0xdAC17F958D2ee523a2206206994597C13D831ec7', 6],
    tron: ['TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', 6],
    base: ['0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2', 6],
    arbitrum: ['0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', 6],
    polygon: ['0xc2132D05D31c914a87C6611C10748AEb04B58e8F', 6],
    avalanche: ['0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', 6],
    optimism: ['0x94b008aA00579c1307B0EF2c499aD98a8ce58e58', 6],
  },
  USDC: {
    bsc: ['0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', 18],
    solana: ['EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', 6],
    ethereum: ['0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', 6],
    base: ['0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 6],
    arbitrum: ['0xaf88d065e77c8cC2239327C5EDb3A432268e5831', 6],
    polygon: ['0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', 6],
    avalanche: ['0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', 6],
    optimism: ['0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', 6],
  },
};

const PRICE_IDS = {
  BTC: 'bitcoin', LTC: 'litecoin', ETH: 'ethereum', BNB: 'binancecoin', SOL: 'solana',
  XRP: 'ripple', TRX: 'tron', POL: 'polygon-ecosystem-token', AVAX: 'avalanche-2', HYPE: 'hyperliquid',
  USDT: 'tether', USDC: 'usd-coin',
};

/** The add menu, in order. */
const MENU = [
  'litecoin', 'USDT', 'bsc', 'solana', 'ethereum', 'bitcoin', 'zcash', 'USDC', 'sui', 'hyperliquid',
  'xrp', 'tron', 'base', 'arbitrum', 'polygon', 'avalanche', 'optimism', 'custom',
];

const assetOf = (network, token) => token ?? NETWORKS[network].coin;
const labelOf = (wallet) => `${wallet.asset} · ${NETWORKS[wallet.network].name}`;
const isLive = (wallet) => Boolean(NETWORKS[wallet.network].kind);

// Owners Society does not support memecoins: none are offered, and wallets cannot be labelled as one.
const MEMECOIN = /(?<![a-z])(doge(coin)?|shib(a ?inu)?|pepe(coin)?|bonk|floki|dog ?wif ?hat|wif|meme ?(coin|token)s?|pump ?\.? ?fun|popcat|fartcoin)(?![a-z])/i;
const isMemecoin = (text) => MEMECOIN.test(text);

/** Best guess from the address alone. 0x addresses work on many chains, so Ethereum is assumed. */
function detectNetwork(address) {
  const order = [['btc', 'bitcoin'], ['ltc', 'litecoin'], ['tron', 'tron'], ['xrp', 'xrp'], ['zcash', 'zcash'],
    ['evm', 'ethereum'], ['solana', 'solana']];
  return order.find(([rule]) => ADDRESS[rule].test(address))?.[1] ?? null;
}

/** Returns an error message, or null. Secrets are refused before anything is stored. */
function addressError(network, address) {
  if (/\s/.test(address)) return 'Addresses have no spaces. Never enter a seed phrase.';
  const rule = NETWORKS[network].address;
  const looksSecret = /^(0x)?[0-9a-fA-F]{64}$/.test(address) || /^(xprv|yprv|zprv|Ltpv)/.test(address)
    || /^[5KLT6][1-9A-HJ-NP-Za-km-z]{50,51}$/.test(address) || /^[1-9A-HJ-NP-Za-km-z]{80,90}$/.test(address);
  if (looksSecret && rule !== 'sui') return 'That looks like a private key. It was not saved. If you shared it, move your funds.';
  return ADDRESS[rule].test(address) ? null : `That is not a valid ${NETWORKS[network].name} address.`;
}

module.exports = { NETWORKS, TOKENS, PRICE_IDS, MENU, assetOf, labelOf, isLive, addressError, isMemecoin, detectNetwork };
