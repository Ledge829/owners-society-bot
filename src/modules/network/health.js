'use strict';

const { lookupInvite } = require('./invites');
const views = require('./views');
const { EMOJI } = require('../../utils/ui');

const DAY = 24 * 60 * 60 * 1000;

function createInviteHealth({ network, guildConfig, pause = 2000 }) {
  let running = false;

  async function notify(client, row) {
    const message = views.card('Server invite no longer valid', [
      `The invite for **${views.safe(row.name)}** is invalid, so it no longer counts toward your network total.`,
      guildConfig.get(row.guild_id).networkEnabled
        ? 'To re-verify: open a network ticket in Owners Society, send a new invite that never expires, and follow the steps.'
        : 'To re-verify: send Owners Society staff a new invite that never expires.',
    ], { emoji: EMOJI.warning });
    try {
      const user = await client.users.fetch(row.owner_id);
      await user.send(message);
    } catch {
      const { logChannelId, staffRoleId } = guildConfig.get(row.guild_id);
      const channel = logChannelId ? await client.channels.fetch(logChannelId).catch(() => null) : null;
      const text = `I could not DM <@${row.owner_id}> about the invalid invite for **${views.safe(row.name)}**.`;
      if (!channel) return console.warn(text);
      await channel.send({
        ...views.card('DM failed', [staffRoleId ? `<@&${staffRoleId}> ${text}` : text], { emoji: EMOJI.warning }),
        allowedMentions: { roles: staffRoleId ? [staffRoleId] : [] },
      });
    }
    return undefined;
  }

  /** Checks each verified server at most once a day. */
  return async function check(client, now = Date.now()) {
    if (running) return;
    running = true;
    try {
      for (const row of network.staleServers(now - DAY)) {
        const found = await lookupInvite(client, row.invite_code);
        if (found.ok && found.serverId === row.server_id) {
          network.refreshCount(row, found.memberCount, found.name);
        } else if (found.ok || found.reason === 'invalid') {
          // Also covers a vanity link that now points to a different server.
          network.markInvalid(row);
          await notify(client, row);
        }
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
    } finally {
      running = false;
    }
  };
}

module.exports = { createInviteHealth };
