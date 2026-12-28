'use strict';

const { NETWORKS } = require('./chains');

const MAX_WALLETS = 25;

function createWalletStore(db) {
  const list = db.prepare('SELECT * FROM wallets WHERE user_id = ? ORDER BY id');
  const find = db.prepare('SELECT * FROM wallets WHERE user_id = ? AND id = ?');
  const insert = db.prepare(`INSERT INTO wallets (user_id, asset, network, address, label, created_at)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (user_id, asset, network, address) DO UPDATE SET label = excluded.label`);
  const exists = db.prepare('SELECT 1 FROM wallets WHERE user_id = ? AND asset = ? AND network = ? AND address = ?');
  const remove = db.prepare('DELETE FROM wallets WHERE user_id = ? AND id = ?');

  // Wallets on a network that is no longer offered stay in the database but are not shown.
  const offered = (wallet) => Boolean(wallet && NETWORKS[wallet.network]);
  const listed = (userId) => list.all(userId).filter(offered);

  return {
    list: listed,
    find: (userId, id) => { const row = find.get(userId, Number(id)); return offered(row) ? row : undefined; },
    /** false when the user is at the limit. */
    save(userId, { asset, network, address, label }) {
      if (!exists.get(userId, asset, network, address) && listed(userId).length >= MAX_WALLETS) return false;
      insert.run(userId, asset, network, address, label || null, Date.now());
      return true;
    },
    remove: (userId, id) => Number(remove.run(userId, Number(id)).changes) === 1,
  };
}

module.exports = { createWalletStore, MAX_WALLETS };
