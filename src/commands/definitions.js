'use strict';

const { SlashCommandBuilder, InteractionContextType, ChannelType } = require('discord.js');

const base = (name, description) => new SlashCommandBuilder()
  .setName(name).setDescription(description).setContexts(InteractionContextType.Guild);
const sub = (builder, name, description, extend = (s) => s) => builder
  .addSubcommand((s) => extend(s.setName(name).setDescription(description)));

const prefix = base('prefix', 'View or change the bot prefix');
sub(prefix, 'view', 'Show the current prefix');
sub(prefix, 'set', 'Change the prefix (owner or developer)', (s) => s.addStringOption(
  (o) => o.setName('value').setDescription('New prefix').setRequired(true).setMaxLength(5)));

const staffrole = base('staffrole', 'Set the staff role (owner or developer)')
  .addRoleOption((o) => o.setName('role').setDescription('Staff role').setRequired(true));

const settings = base('settings', 'Bot settings (owner or developer)');
sub(settings, 'view', 'Show current settings');
sub(settings, 'censor', 'Censor blacklisted words in snipes', (s) => s.addBooleanOption(
  (o) => o.setName('enabled').setDescription('On or off').setRequired(true)));
sub(settings, 'logchannel', 'Channel for staff alerts', (s) => s.addChannelOption(
  (o) => o.setName('channel').setDescription('Channel').addChannelTypes(ChannelType.GuildText).setRequired(true)));
sub(settings, 'ticketcategory', 'Category for new tickets', (s) => s.addChannelOption(
  (o) => o.setName('category').setDescription('Category').addChannelTypes(ChannelType.GuildCategory).setRequired(true)));

const automod = base('automod', 'Blacklist and bypasses (owner or developer)');
for (const [name, description] of [['add', 'Add words'], ['remove', 'Remove words']]) {
  sub(automod, name, `${description} (comma-separated)`, (s) => s.addStringOption(
    (o) => o.setName('words').setDescription('word1, word2').setRequired(true).setMaxLength(1500)));
}
sub(automod, 'list', 'View the blacklist and bypasses');
for (const [name, description] of [['bypass', 'Add a bypass'], ['unbypass', 'Remove a bypass']]) {
  sub(automod, name, description, (s) => s.addMentionableOption(
    (o) => o.setName('target').setDescription('User or role').setRequired(true)));
}

const thresholds = base('thresholds', 'Network milestones (owner or developer)');
const members = (o) => o.setName('members').setDescription('Member count').setRequired(true).setMinValue(1);
sub(thresholds, 'list', 'View milestones');
sub(thresholds, 'add', 'Add a milestone', (s) => s.addIntegerOption(members)
  .addRoleOption((o) => o.setName('role').setDescription('Role')));
sub(thresholds, 'change', 'Change a milestone or its role', (s) => s.addIntegerOption(members)
  .addIntegerOption((o) => o.setName('new_members').setDescription('New member count').setMinValue(1))
  .addRoleOption((o) => o.setName('role').setDescription('New role')));
sub(thresholds, 'remove', 'Remove a milestone', (s) => s.addIntegerOption(members));

sub(settings, 'verifiedrole', 'Role for verified owners (1K+)', (s) => s.addRoleOption(
  (o) => o.setName('role').setDescription('Role').setRequired(true)));

const user = base('user', 'Look up members');
sub(user, 'servers', 'See a verified network', (s) => s.addUserOption(
  (o) => o.setName('user').setDescription('Leave empty to see your own')));

const network = base('network', 'Freeze or enable network verification (owner or developer)');
sub(network, 'freeze', 'Turn network verification off and keep the data');
sub(network, 'enable', 'Turn network verification back on');

const ticketpanel = base('ticketpanel', 'Post the network ticket button here (owner or developer)');

const useradd = base('useradd', 'Staff: add to a network');
sub(useradd, 'servers', 'Add a verified server', (s) => s
  .addUserOption((o) => o.setName('user').setDescription('Owner').setRequired(true))
  .addStringOption((o) => o.setName('invite').setDescription('Invite link').setRequired(true))
  .addIntegerOption((o) => o.setName('members').setDescription('Override the member count').setMinValue(1)));
const userremove = base('userremove', 'Staff: remove from a network');
sub(userremove, 'servers', 'Remove a verified server', (s) => s
  .addUserOption((o) => o.setName('user').setDescription('Owner').setRequired(true))
  .addStringOption((o) => o.setName('server').setDescription('Server').setRequired(true).setAutocomplete(true)));

module.exports = [prefix, staffrole, settings, automod, thresholds, ticketpanel, useradd, userremove, user, network]
  .map((command) => command.toJSON());
