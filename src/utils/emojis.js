'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Coin emojis are matched by name (the bot's own first, then the server's). Missing ones are
// downloaded from CoinGecko, which already provides our prices, and uploaded to the application.
const COINS = {
  LTC: ['Litecoin', 'litecoin'], SOL: ['Sol', 'solana'], USDT: ['Tether', 'tether'], BNB: ['BnB', 'binancecoin'],
  USDC: ['UsdC', 'usd-coin'], ETH: ['Ethereum', 'ethereum'], BTC: ['Bitcoin', 'bitcoin'], ZEC: ['Zcash', 'zcash'],
  SUI: ['Sui', 'sui'], HYPE: ['Hyperliquid', 'hyperliquid'], XRP: ['XRP', 'ripple'], TRX: ['Tron', 'tron'],
  POL: ['Polygon', 'polygon-ecosystem-token'], AVAX: ['Avalanche', 'avalanche-2'],
};
// The bot's own marks. External emojis show as ":Name:" where members cannot use them,
// so the bot keeps a copy on its application.
const MARKS = { Giveaways: '1572859966140715118',  Ocm: '1563423570174935081', Paragon: '1558490879696830514', Forward: '1559211824434388992' };
const own = new Map();

async function copyMarks(client, existing, fetchImpl = fetch) {
  for (const [name, id] of Object.entries(MARKS)) {
    try {
      let emoji = existing.find((e) => e.name === name);
      emoji ??= await client.application.emojis.create({
        attachment: await download(`https://cdn.discordapp.com/emojis/${id}.png?size=128`, fetchImpl), name,
      });
      own.set(name, `<:${name}:${emoji.id}>`);
    } catch (error) {
      console.warn(`Emoji ${name} failed: ${error.message}`);
    }
  }
}

const mark = (name) => own.get(name) ?? `<:${name}:${MARKS[name]}>`;

// Custom emojis typed into names, such as "<:crown:123>".
const CUSTOM = /<(a?):(\w{2,32}):(\d{15,22})>/g;

/**
 * Copies any custom emojis in the text to the application, so they show wherever the bot posts,
 * and returns the text pointing at the copies. An emoji that cannot be copied is left as it was.
 */
async function adopt(client, text, fetchImpl = fetch) {
  const used = [...text.matchAll(CUSTOM)];
  if (!used.length) return text;
  const have = [...((await client.application.emojis.fetch().catch(() => null))?.values() ?? [])];
  let result = text;
  for (const [token, animated, name, id] of used) {
    if (have.some((e) => e.id === id)) continue;
    const copy = `${name.slice(0, 20)}_${id.slice(-6)}`;
    try {
      let emoji = have.find((e) => e.name === copy);
      if (!emoji) {
        const url = `https://cdn.discordapp.com/emojis/${id}.${animated ? 'gif' : 'png'}?size=128`;
        emoji = await client.application.emojis.create({ attachment: await download(url, fetchImpl), name: copy });
        have.push(emoji);
      }
      result = result.replaceAll(token, `<${animated}:${copy}:${emoji.id}>`);
    } catch (error) {
      console.warn(`Emoji ${name} failed: ${error.message}`);
    }
  }
  return result;
}

// The server's own artwork, shipped in assets/emojis and uploaded to the application as "os_<name>".
// It takes priority over any other emoji of the same coin.
const ART_DIR = path.join(__dirname, '../../assets/emojis');
const ART = ['Litecoin', 'Bitcoin', 'Ethereum', 'Tether', 'BnB', 'Sol', 'Tron', 'Plus', 'Minus', 'Like', 'Dislike', 'Star'];
const FALLBACK = { Plus: '➕', Minus: '➖', Like: '👍', Dislike: '👎', Star: '⭐' };
const art = new Map();

async function uploadArt(client, existing) {
  const wanted = ART.filter((name) => !art.has(name));
  if (!wanted.length) return;
  const have = existing ?? [...((await client.application.emojis.fetch().catch(() => null))?.values() ?? [])];
  for (const name of wanted) {
    try {
      const full = `os_${name}`;
      const emoji = have.find((e) => e.name === full)
        ?? await client.application.emojis.create({ attachment: fs.readFileSync(path.join(ART_DIR, `${name}.png`)), name: full });
      art.set(name, { id: emoji.id, name: full, animated: false });
    } catch (error) {
      console.warn(`Emoji ${name} failed: ${error.message}`);
    }
  }
}

const format = (e) => `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`;
/** Plus, minus, like, dislike and star; the standard emoji until the upload has worked. */
const icon = (name) => (art.has(name) ? format(art.get(name)) : FALLBACK[name]);

const MAX_BYTES = 256_000; // Discord's emoji limit
const found = new Map();

function register(emojis) {
  for (const emoji of emojis) {
    const key = emoji.name?.toLowerCase();
    if (key && !found.has(key)) found.set(key, { id: emoji.id, name: emoji.name, animated: Boolean(emoji.animated) });
  }
}

const missing = () => Object.values(COINS).filter(([name]) => !art.has(name) && !found.has(name.toLowerCase()));

async function download(url, fetchImpl) {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

/** Uploads icons for coins that have no emoji yet. Safe to call again after a failure. */
async function upload(client, fetchImpl = fetch) {
  const wanted = missing();
  if (!wanted.length) return;
  const ids = wanted.map(([, id]) => id).join(',');
  const response = await fetchImpl(`https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${ids}`, {
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`CoinGecko HTTP ${response.status}`);
  const images = new Map((await response.json()).map((coin) => [coin.id, coin.image]));
  for (const [name, id] of wanted) {
    const url = images.get(id);
    if (!url?.startsWith('https://')) continue;
    try {
      let image = await download(url, fetchImpl);
      if (image.length > MAX_BYTES) image = await download(url.replace('/large/', '/small/'), fetchImpl);
      register([await client.application.emojis.create({ attachment: image, name })]);
    } catch (error) {
      console.warn(`Emoji ${name} failed: ${error.message}`);
    }
  }
}

async function load(client, guildId, fetchImpl) {
  const app = await client.application.emojis.fetch().catch(() => null);
  register(app?.values() ?? []);
  if (app) await copyMarks(client, [...app.values()], fetchImpl);
  if (app) await uploadArt(client, [...app.values()]);
  const guild = await client.guilds.fetch(guildId).catch(() => null);
  const own = await guild?.emojis.fetch().catch(() => null);
  register(own?.values() ?? []);
  await upload(client, fetchImpl).catch((error) => console.warn(`Emoji download failed: ${error.message}`));
  const left = missing().map(([name]) => name);
  console.log(left.length ? `Coin emojis missing: ${left.join(', ')}` : 'All coin emojis found.');
}

/** For select menu options: { id, name } or null. */
const coin = (asset) => {
  if (!COINS[asset]) return null;
  const [name] = COINS[asset];
  return art.get(name) ?? found.get(name.toLowerCase()) ?? null;
};
/** For text: "<:Name:id> " or "". */
const tag = (asset) => {
  const e = coin(asset);
  return e ? `${format(e)} ` : '';
};

module.exports = { CUSTOM, adopt, icon, uploadArt, mark, copyMarks, load, upload, register, missing, coin, tag };
