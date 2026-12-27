'use strict';

// Coin emojis are looked up by name, from the bot's own emojis first, then the server's.
const NAMES = { LTC: 'Litecoin', SOL: 'Sol', USDT: 'Tether', BNB: 'BnB', USDC: 'UsdC' };
const found = new Map();

function register(emojis) {
  for (const emoji of emojis) {
    const key = emoji.name?.toLowerCase();
    if (key && !found.has(key)) found.set(key, { id: emoji.id, name: emoji.name, animated: Boolean(emoji.animated) });
  }
}

async function load(client, guildId) {
  const app = await client.application.emojis.fetch().catch(() => null);
  register(app?.values() ?? []);
  const guild = await client.guilds.fetch(guildId).catch(() => null);
  const own = await guild?.emojis.fetch().catch(() => null);
  register(own?.values() ?? []);
  const missing = Object.values(NAMES).filter((name) => !found.has(name.toLowerCase()));
  console.log(missing.length ? `Coin emojis missing: ${missing.join(', ')}` : 'All coin emojis found.');
}

/** For select menu options: { id, name } or null. */
const coin = (asset) => (NAMES[asset] ? found.get(NAMES[asset].toLowerCase()) ?? null : null);
/** For text: "<:Name:id> " or "". */
const tag = (asset) => {
  const e = coin(asset);
  return e ? `<${e.animated ? 'a' : ''}:${e.name}:${e.id}> ` : '';
};

module.exports = { load, register, coin, tag };
