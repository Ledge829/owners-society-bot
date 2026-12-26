'use strict';

const UNKNOWN_INVITE = 10006;
const PATTERN = /(?:https?:\/\/)?(?:www\.)?(?:discord\.gg|discord(?:app)?\.com\/invite)\/([a-z0-9-]{2,32})/gi;
const MAX_PER_MESSAGE = 10;

const extractCodes = (text) => [...new Set([...text.matchAll(PATTERN)].map((m) => m[1]))].slice(0, MAX_PER_MESSAGE);

/**
 * { ok, serverId, name, memberCount|null } or { ok:false, reason:'invalid'|'unavailable' }.
 * Only Discord's "Unknown Invite" counts as invalid; outages and limits do not.
 * memberCount is the approximate total, never the online count.
 */
async function lookupInvite(client, code) {
  try {
    const invite = await client.fetchInvite(code);
    if (!invite.guild) return { ok: false, reason: 'invalid' }; // group DM invite
    const count = invite.memberCount;
    return {
      ok: true,
      serverId: invite.guild.id,
      name: invite.guild.name,
      memberCount: Number.isInteger(count) && count > 0 ? count : null,
    };
  } catch (error) {
    return { ok: false, reason: error.code === UNKNOWN_INVITE ? 'invalid' : 'unavailable' };
  }
}

module.exports = { extractCodes, lookupInvite, UNKNOWN_INVITE };
