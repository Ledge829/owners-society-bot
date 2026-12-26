'use strict';

/** All checks run server-side against the acting member. */
function createPermissions(config, guildConfig) {
  const isDeveloper = (userId) => userId === config.developerId;
  const isOwner = (guild, userId) => userId === (config.ownerId ?? guild.ownerId);
  const isAdmin = (guild, userId) => isDeveloper(userId) || isOwner(guild, userId);

  function isStaff(guild, member) {
    const { staffRoleId } = guildConfig.get(guild.id);
    return Boolean(staffRoleId && member?.roles?.cache?.has(staffRoleId));
  }

  return { isDeveloper, isOwner, isAdmin, isStaff };
}

module.exports = { createPermissions };
