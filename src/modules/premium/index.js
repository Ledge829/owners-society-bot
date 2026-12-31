'use strict';

// Premium access: owner or developer commands that give and take the premium role.
// The bot never handles money, creates channels or changes channel permissions.
const { MessageFlags } = require('discord.js');
const views = require('../network/views');

const note = (body, options = {}) => views.card('Premium', [body], { ephemeral: true, ...options });

function createPremium({ db, permissions, guides, network }) {
  const grantRow = db.prepare('INSERT OR REPLACE INTO premium_members (guild_id, user_id, granted_by, granted_at) VALUES (?, ?, ?, ?)');
  const revokeRow = db.prepare('DELETE FROM premium_members WHERE guild_id = ? AND user_id = ?');

  const handlers = {
    async setup(i) {
      const { guild } = i;
      const target = i.options.getChannel('channel', true);
      const role = i.options.getRole('role', true);
      if (role.id === guild.id) return note('Pick a real role, not everyone.');
      guides.setSetting(guild.id, 'premium_role_id', role.id);
      guides.setSetting(guild.id, 'premium_channel_id', target.id);
      network.audit(guild.id, i.user.id, 'premium.setup', { channel: target.id, role: role.id });
      return note(`Saved. In the settings of <#${target.id}>, turn off **View Channel** for everyone and allow it for <@&${role.id}>. Then post the panel with \`/guide panel version:premium\`.`);
    },

    async grant(i) {
      const user = i.options.getUser('user', true);
      const { premium_role_id: roleId } = guides.settings(i.guildId);
      if (!roleId) return note('Run `/premium setup` first.');
      if (user.bot) return note('Choose a person, not a bot.');
      try {
        const member = await i.guild.members.fetch(user.id);
        await member.roles.add(roleId);
      } catch (error) {
        console.warn(`Premium grant failed: ${error.message}`);
        return note('I could not give the role. Check they are in the server, I have Manage Roles, and my role is above the premium role.');
      }
      grantRow.run(i.guildId, user.id, i.user.id, Date.now());
      network.audit(i.guildId, i.user.id, 'premium.grant', { user: user.id });
      return note(`<@${user.id}> now has premium access.`);
    },

    async revoke(i) {
      const user = i.options.getUser('user', true);
      const { premium_role_id: roleId } = guides.settings(i.guildId);
      revokeRow.run(i.guildId, user.id);
      network.audit(i.guildId, i.user.id, 'premium.revoke', { user: user.id });
      const member = await i.guild.members.fetch(user.id).catch(() => null);
      if (member && roleId) {
        try {
          await member.roles.remove(roleId);
        } catch {
          return note(`Access record removed, but I could not take the role from <@${user.id}>. Remove it by hand.`);
        }
      }
      return note(`Premium access removed from <@${user.id}>.`);
    },
  };

  return {
    async command(i) {
      if (!permissions.isAdmin(i.guild, i.user.id)) return i.reply(note('Only the owner or developer can manage premium.'));
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const result = await handlers[i.options.getSubcommand()](i);
      return i.editReply({ ...result, flags: MessageFlags.IsComponentsV2 });
    },
    /** Buttons on panels and tickets posted before the Get Premium button was removed. */
    component(i) {
      return i.reply(note('Premium tickets are no longer opened here. Ask the owner or developer for access.'));
    },
  };
}

module.exports = { createPremium };
