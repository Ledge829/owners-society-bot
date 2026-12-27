'use strict';

const { transaction } = require('../../database');
const { createAudit } = require('../../services/audit');

const CLOSE_DELAY_MS = 60 * 60 * 1000;
const MAX_SUBMISSIONS = 25;
const MIN_MEMBERS = 1000;
const DEFAULT_THRESHOLDS = [100_000, 200_000, 500_000, 1_000_000];

function createNetwork(db) {
  const audit = createAudit(db);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => Number(db.prepare(sql).run(...args).changes);

  const ticket = (id) => one('SELECT * FROM tickets WHERE id = ?', id);
  const total = (guildId, ownerId) => one(
    "SELECT COALESCE(SUM(member_count),0) AS n FROM servers WHERE guild_id=? AND owner_id=? AND status='verified' AND invalid=0",
    guildId, ownerId,
  ).n;
  const server = (guildId, ownerId, serverId) => one(
    'SELECT * FROM servers WHERE guild_id=? AND owner_id=? AND server_id=?', guildId, ownerId, serverId,
  );

  /** Compare-and-set, so two clicks cannot both win. */
  function move(id, from, to) {
    return run('UPDATE tickets SET status=? WHERE id=? AND status=?', to, id, from) === 1;
  }

  function upsertServer(guildId, ownerId, info, actorId) {
    const now = Date.now();
    run(`INSERT INTO servers (guild_id,owner_id,server_id,name,invite_code,member_count,status,verified_by,verified_at,checked_at)
         VALUES (?,?,?,?,?,?,'verified',?,?,?)
         ON CONFLICT (guild_id,owner_id,server_id) DO UPDATE SET name=excluded.name, invite_code=excluded.invite_code,
           member_count=excluded.member_count, status='verified', invalid=0, dm_pending=0,
           verified_by=excluded.verified_by, verified_at=excluded.verified_at, checked_at=excluded.checked_at`,
    guildId, ownerId, info.serverId, info.name, info.inviteCode, info.memberCount, actorId, now, now);
  }

  const alreadyCounted = (row) => Boolean(row && row.status === 'verified' && !row.invalid);

  return {
    ticket,
    total,
    server,
    ticketByChannel: (channelId) => one('SELECT * FROM tickets WHERE channel_id=?', channelId),
    openTicket: (guildId, ownerId) => one(
      "SELECT * FROM tickets WHERE guild_id=? AND owner_id=? AND status<>'closed'", guildId, ownerId,
    ),

    /** Returns the new ticket id, or null if one is already open. */
    reserveTicket(guildId, ownerId) {
      try {
        return Number(db.prepare(
          "INSERT INTO tickets (guild_id,owner_id,status,created_at) VALUES (?,?,'opening',?)",
        ).run(guildId, ownerId, Date.now()).lastInsertRowid);
      } catch (error) {
        if (/UNIQUE/i.test(error.message)) return null;
        throw error;
      }
    },
    attachChannel: (id, channelId) => run(
      "UPDATE tickets SET channel_id=?, status='collecting' WHERE id=? AND status='opening'", channelId, id,
    ),
    discardTicket: (id) => run("DELETE FROM tickets WHERE id=? AND status='opening'", id),
    discardStaleReservations: () => run("DELETE FROM tickets WHERE status='opening'"),
    setSummary: (id, messageId) => run('UPDATE tickets SET summary_message_id=? WHERE id=?', messageId, id),

    submissions: (ticketId) => all('SELECT * FROM submissions WHERE ticket_id=? ORDER BY rowid', ticketId),

    addSubmission(ticketId, info) {
      return transaction(db, () => {
        const t = ticket(ticketId);
        if (t?.status !== 'collecting') return 'locked';
        if (alreadyCounted(server(t.guild_id, t.owner_id, info.serverId))) return 'already-verified';
        if (one('SELECT 1 FROM submissions WHERE ticket_id=? AND server_id=?', ticketId, info.serverId)) return 'duplicate';
        if (one('SELECT COUNT(*) AS n FROM submissions WHERE ticket_id=?', ticketId).n >= MAX_SUBMISSIONS) return 'full';
        run('INSERT INTO submissions (ticket_id,server_id,name,invite_code,member_count) VALUES (?,?,?,?,?)',
          ticketId, info.serverId, info.name, info.inviteCode, info.memberCount);
        audit(t.guild_id, t.owner_id, 'server.submitted', { ticketId, ...info });
        return 'added';
      });
    },

    /** Returns ok, empty, below (under the 1K minimum) or locked. */
    finishSubmitting(id) {
      const t = ticket(id);
      if (t?.status !== 'collecting') return 'locked';
      const subs = all('SELECT member_count FROM submissions WHERE ticket_id=?', id);
      if (!subs.length) return 'empty';
      const combined = total(t.guild_id, t.owner_id) + subs.reduce((n, s) => n + (s.member_count ?? 0), 0);
      // An unknown count goes to staff rather than being treated as zero.
      if (combined < MIN_MEMBERS && subs.every((s) => s.member_count !== null)) return 'below';
      return move(id, 'collecting', 'proof') ? 'ok' : 'locked';
    },

    removeSubmission(ticketId, serverId) {
      const t = ticket(ticketId);
      if (t?.status !== 'collecting') return false;
      const done = run("DELETE FROM submissions WHERE ticket_id=? AND server_id=? AND status='pending'", ticketId, serverId) === 1;
      if (done) audit(t.guild_id, t.owner_id, 'server.withdrawn', { ticketId, serverId });
      return done;
    },

    addProof(id, link) {
      const t = ticket(id);
      if (t?.status !== 'proof') return 0;
      const links = [...JSON.parse(t.proof_links), link].slice(-10);
      run('UPDATE tickets SET proof_links=? WHERE id=?', JSON.stringify(links), id);
      return links.length;
    },

    sendToStaff(id) {
      const t = ticket(id);
      return Boolean(t && JSON.parse(t.proof_links).length) && move(id, 'proof', 'review');
    },

    /** action: verify | only | reject | unverify. Returns a status string. */
    review(ticketId, action, serverId, actorId) {
      return transaction(db, () => {
        const t = ticket(ticketId);
        if (t?.status !== 'review') return 'locked';
        const { guild_id: guildId, owner_id: ownerId } = t;
        const before = total(guildId, ownerId);
        const log = (name, extra = {}) => audit(guildId, actorId, name, {
          ticketId, ownerId, serverId, before, after: total(guildId, ownerId), ...extra,
        });

        if (action === 'unverify') {
          if (!run("UPDATE servers SET status='removed' WHERE guild_id=? AND owner_id=? AND server_id=? AND status='verified'",
            guildId, ownerId, serverId)) return 'not-verified';
          run("UPDATE submissions SET status='rejected' WHERE ticket_id=? AND server_id=?", ticketId, serverId);
          log('server.unverified');
          return 'ok';
        }

        const sub = one('SELECT * FROM submissions WHERE ticket_id=? AND server_id=?', ticketId, serverId);
        if (!sub) return 'not-submitted';
        if (action === 'reject') {
          if (sub.status !== 'pending') return 'already-processed';
          run("UPDATE submissions SET status='rejected' WHERE ticket_id=? AND server_id=?", ticketId, serverId);
          log('server.rejected');
          return 'ok';
        }
        if (sub.status === 'verified') return 'already-processed';
        if (sub.member_count === null) return 'no-count';
        upsertServer(guildId, ownerId, {
          serverId, name: sub.name, inviteCode: sub.invite_code, memberCount: sub.member_count,
        }, actorId);
        run("UPDATE submissions SET status='verified' WHERE ticket_id=? AND server_id=?", ticketId, serverId);
        if (action === 'verify') run('UPDATE tickets SET role_step=1 WHERE id=?', ticketId);
        log('server.verified', { roleStep: action === 'verify' });
        return 'ok';
      });
    },

    /** Staff finish: starts the one-hour close timer. */
    finishReview(ticketId, actorId, now = Date.now()) {
      return transaction(db, () => {
        const done = run("UPDATE tickets SET status='processed', close_at=? WHERE id=? AND status='review'",
          now + CLOSE_DELAY_MS, ticketId) === 1;
        if (done) {
          const t = ticket(ticketId);
          audit(t.guild_id, actorId, 'ticket.processed', { ticketId, ownerId: t.owner_id, total: total(t.guild_id, t.owner_id) });
        }
        return done;
      });
    },

    close(ticketId, actorId) {
      return transaction(db, () => {
        const done = run("UPDATE tickets SET status='closed', close_at=NULL, closed_at=? WHERE id=? AND status<>'closed'",
          Date.now(), ticketId) === 1;
        if (done) audit(ticket(ticketId).guild_id, actorId, 'ticket.closed', { ticketId });
        return done;
      });
    },
    dueTickets: (now = Date.now()) => all("SELECT * FROM tickets WHERE status='processed' AND close_at<=?", now),

    // ---- direct management ----
    addServer(guildId, ownerId, info, actorId) {
      return transaction(db, () => {
        if (alreadyCounted(server(guildId, ownerId, info.serverId))) return false;
        const before = total(guildId, ownerId);
        upsertServer(guildId, ownerId, info, actorId);
        audit(guildId, actorId, 'server.added', { ownerId, ...info, before, after: total(guildId, ownerId) });
        return true;
      });
    },
    removeServer(guildId, ownerId, serverId, actorId) {
      return transaction(db, () => {
        const before = total(guildId, ownerId);
        const done = run("UPDATE servers SET status='removed' WHERE guild_id=? AND owner_id=? AND server_id=? AND status='verified'",
          guildId, ownerId, serverId) === 1;
        if (done) audit(guildId, actorId, 'server.removed', { ownerId, serverId, before, after: total(guildId, ownerId) });
        return done;
      });
    },
    ownerServers: (guildId, ownerId) => all(
      "SELECT * FROM servers WHERE guild_id=? AND owner_id=? AND status='verified' ORDER BY member_count DESC",
      guildId, ownerId,
    ),

    // ---- invite health ----
    staleServers: (before) => all("SELECT * FROM servers WHERE status='verified' AND invalid=0 AND checked_at<? ORDER BY checked_at", before),
    refreshCount(row, memberCount, name) {
      run('UPDATE servers SET member_count=?, name=?, checked_at=? WHERE guild_id=? AND owner_id=? AND server_id=?',
        memberCount ?? row.member_count, name, Date.now(), row.guild_id, row.owner_id, row.server_id);
    },
    markInvalid(row) {
      transaction(db, () => {
        const before = total(row.guild_id, row.owner_id);
        run('UPDATE servers SET invalid=1, checked_at=? WHERE guild_id=? AND owner_id=? AND server_id=?',
          Date.now(), row.guild_id, row.owner_id, row.server_id);
        audit(row.guild_id, 'system', 'server.invalid', {
          ownerId: row.owner_id, serverId: row.server_id, before, after: total(row.guild_id, row.owner_id),
        });
      });
    },

    // ---- thresholds ----
    seedThresholds(guildId) {
      transaction(db, () => {
        run('INSERT OR IGNORE INTO guild_config (guild_id) VALUES (?)', guildId);
        if (!run('UPDATE guild_config SET thresholds_seeded=1 WHERE guild_id=? AND thresholds_seeded=0', guildId)) return;
        for (const members of DEFAULT_THRESHOLDS) run('INSERT OR IGNORE INTO thresholds (guild_id,members) VALUES (?,?)', guildId, members);
      });
    },
    thresholds: (guildId) => all('SELECT * FROM thresholds WHERE guild_id=? ORDER BY members', guildId),
    addThreshold(guildId, members, roleId, actorId) {
      if (all('SELECT 1 FROM thresholds WHERE guild_id=?', guildId).length >= 25) return false;
      const done = run('INSERT OR IGNORE INTO thresholds (guild_id,members,role_id) VALUES (?,?,?)', guildId, members, roleId) === 1;
      if (done) audit(guildId, actorId, 'threshold.added', { members, roleId });
      return done;
    },
    changeThreshold(guildId, members, { newMembers, roleId }, actorId) {
      const row = one('SELECT * FROM thresholds WHERE guild_id=? AND members=?', guildId, members);
      if (!row) return false;
      const next = newMembers ?? row.members;
      if (next !== row.members && one('SELECT 1 FROM thresholds WHERE guild_id=? AND members=?', guildId, next)) return false;
      run('UPDATE thresholds SET members=?, role_id=? WHERE id=?', next, roleId ?? row.role_id, row.id);
      audit(guildId, actorId, 'threshold.changed', { from: row.members, to: next, roleId: roleId ?? row.role_id });
      return true;
    },
    removeThreshold(guildId, members, actorId) {
      const done = run('DELETE FROM thresholds WHERE guild_id=? AND members=?', guildId, members) === 1;
      if (done) audit(guildId, actorId, 'threshold.removed', { members });
      return done;
    },
    audit,
  };
}

module.exports = { createNetwork, MIN_MEMBERS, CLOSE_DELAY_MS, DEFAULT_THRESHOLDS };
