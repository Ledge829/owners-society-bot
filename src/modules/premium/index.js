'use strict';

// Premium access: a ticket to pay in, and owner or developer commands that grant the role.
// The bot never handles money itself.
const {
  ChannelType, PermissionFlagsBits: P, OverwriteType, ButtonStyle, MessageFlags,
} = require('discord.js');
const views = require('../network/views');
const { EMOJI } = require('../../utils/ui');

const note = (body, options = {}) => views.card('Premium', [body], { ephemeral: true, ...options });
const MEMBER = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles];

function createPremium({ db, config, guildConfig, permissions, guides, network }) {
  const ticketOf = db.prepare('SELECT * FROM premium_tickets WHERE guild_id = ? AND user_id = ?');
  const ticketIn = db.prepare('SELECT * FROM premium_tickets WHERE guild_id = ? AND channel_id = ?');
  const reserve = db.prepare('INSERT OR IGNORE INTO premium_tickets (guild_id, user_id, opened_at) VALUES (?, ?, ?)');
  const attach = db.prepare('UPDATE premium_tickets SET channel_id = ? WHERE guild_id = ? AND user_id = ?');
  const nextNumber = db.prepare('UPDATE guide_settings SET premium_tickets = premium_tickets + 1 WHERE guild_id = ? RETURNING premium_tickets AS n');
  const drop = db.prepare('DELETE FROM premium_tickets WHERE guild_id = ? AND user_id = ?');
  const grantRow = db.prepare('INSERT OR REPLACE INTO premium_members (guild_id, user_id, granted_by, granted_at) VALUES (?, ?, ?, ?)');
  const revokeRow = db.prepare('DELETE FROM premium_members WHERE guild_id = ? AND user_id = ?');

  const channelOf = (guild, id) => (id ? guild.channels.fetch(id).catch(() => null) : null);

  /** Guild owner, configured owner and developer, limited to those who are in the server. */
  async function managers(guild) {
    const ids = [...new Set([guild.ownerId, config.ownerId, config.developerId].filter(Boolean))];
    const present = await Promise.all(ids.map((id) => guild.members.fetch(id).then(() => id, () => null)));
    return present.filter((id) => id && permissions.isAdmin(guild, id));
  }

  async function buy(i) {
    const { guild, user, client } = i;
    if (guides.hasPremium(i) && !permissions.isAdmin(guild, user.id)) {
      const { premium_channel_id: id } = guides.settings(guild.id);
      return i.reply(note(`You already have premium access${id ? `: <#${id}>` : '.'}`));
    }
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    const done = (body) => i.editReply({ ...note(body), flags: MessageFlags.IsComponentsV2 });

    const existing = ticketOf.get(guild.id, user.id);
    if (existing?.channel_id) {
      if (await channelOf(guild, existing.channel_id)) return done(`You already have a ticket: <#${existing.channel_id}>`);
      drop.run(guild.id, user.id); // deleted by hand
    }
    if (!Number(reserve.run(guild.id, user.id, Date.now()).changes)) return done('Your ticket is being created.');

    let channel;
    try {
      const admins = await managers(guild);
      guides.settings(guild.id); // makes sure the counter row exists
      const { n: number } = nextNumber.get(guild.id);
      // The buyer can also be the owner or developer; Discord rejects an ID listed twice.
      const people = [...new Set([user.id, ...admins])];
      channel = await guild.channels.create({
        name: `premium-${number}`,
        type: ChannelType.GuildText,
        parent: guildConfig.get(guild.id).ticketCategoryId ?? undefined,
        permissionOverwrites: [
          { id: guild.id, type: OverwriteType.Role, deny: [P.ViewChannel] },
          ...people.map((id) => ({ id, type: OverwriteType.Member, allow: MEMBER })),
          { id: client.user.id, type: OverwriteType.Member, allow: [...MEMBER, P.ManageChannels] },
        ],
      });
      attach.run(channel.id, guild.id, user.id);
      // A plain message pings reliably; the card below carries no mentions.
      await channel.send({ content: people.map((id) => `<@${id}>`).join(' '), allowedMentions: { users: people } });
      await channel.send(views.card('Premium Guides', [
          'Say that you want premium access. The **owner or developer** will give you the price and payment details here.',
          `${EMOJI.warning} Only pay using details posted in this ticket by the owner or developer. Ignore anyone who DMs you about it.`,
      ], { rows: [views.row(views.button('g:close', 'Close', ButtonStyle.Danger))] }));
    } catch (error) {
      console.error('Premium ticket failed:', error);
      drop.run(guild.id, user.id);
      await channel?.delete().catch(() => {});
      return done('I could not create the ticket. Check my Manage Channels permission.');
    }
    return done(`Ticket created: <#${channel.id}>`);
  }

  async function close(i, confirmed) {
    const ticket = ticketIn.get(i.guildId, i.channelId);
    if (!ticket) return i.reply(note('This ticket is already closed.'));
    if (i.user.id !== ticket.user_id && !permissions.isAdmin(i.guild, i.user.id)) {
      return i.reply(note('Only the buyer, owner or developer can close this.'));
    }
    if (!confirmed) {
      return i.reply(note('Close and delete this ticket?', {
        rows: [views.row(views.button('g:confirmclose', 'Delete ticket', ButtonStyle.Danger))],
      }));
    }
    await i.reply(note('Closing.'));
    try {
      await i.channel.delete();
      drop.run(i.guildId, ticket.user_id);
    } catch (error) {
      console.warn(`Could not delete premium ticket: ${error.message}`);
    }
    return undefined;
  }

  const handlers = {
    async setup(i) {
      const { guild } = i;
      const target = i.options.getChannel('channel', true);
      const role = i.options.getRole('role', true);
      if (role.id === guild.id) return note('Pick a real role, not everyone.');
      const channel = await channelOf(guild, target.id);
      if (!channel) return note('I cannot find that channel.');
      try {
        // Allow the bot first, so hiding the channel cannot lock it out.
        await channel.permissionOverwrites.edit(i.client.user.id, { ViewChannel: true, SendMessages: true, AttachFiles: true, ReadMessageHistory: true });
        await channel.permissionOverwrites.edit(role.id, { ViewChannel: true, ReadMessageHistory: true });
        await channel.permissionOverwrites.edit(guild.id, { ViewChannel: false });
      } catch (error) {
        console.warn(`Premium setup failed: ${error.message}`);
        return note('I could not set the channel permissions. Give me Manage Channels and Manage Roles, then run this again.');
      }
      guides.setSetting(guild.id, 'premium_role_id', role.id);
      guides.setSetting(guild.id, 'premium_channel_id', channel.id);
      network.audit(guild.id, i.user.id, 'premium.setup', { channel: channel.id, role: role.id });
      return note(`<#${channel.id}> is now visible only to <@&${role.id}> (and admins). Post the panel with \`/guide panel version:premium\`.`);
    },

    async grant(i) {
      const user = i.options.getUser('user', true);
      const { premium_role_id: roleId, premium_channel_id: channelId } = guides.settings(i.guildId);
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
      const ticket = await channelOf(i.guild, ticketOf.get(i.guildId, user.id)?.channel_id);
      try {
        await ticket?.send({ content: `<@${user.id}>`, allowedMentions: { users: [user.id] } });
        await ticket?.send(views.card('Premium unlocked', [`Your premium access is active${channelId ? `: <#${channelId}>` : '.'}`]));
      } catch (error) {
        console.warn(`Could not post in the premium ticket: ${error.message}`);
      }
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
    component(i, [action]) {
      if (action === 'buy') return buy(i);
      return close(i, action === 'confirmclose');
    },
  };
}

module.exports = { createPremium };
