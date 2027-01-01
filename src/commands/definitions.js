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

const network = base('network', 'Freeze or enable network tickets (owner or developer)');
sub(network, 'freeze', 'Turn network tickets off and keep the data');
sub(network, 'enable', 'Turn network tickets back on');

const ticketpanel = base('ticketpanel', 'Post the network ticket button here (owner or developer)');

const userservers = base('userservers', 'Staff: manage verified networks');
sub(userservers, 'add', 'Add a verified server', (s) => s
  .addUserOption((o) => o.setName('user').setDescription('Owner').setRequired(true))
  .addStringOption((o) => o.setName('invite').setDescription('Invite link').setRequired(true))
  .addIntegerOption((o) => o.setName('members').setDescription('Override the member count').setMinValue(1)));
sub(userservers, 'remove', 'Remove a verified server', (s) => s
  .addUserOption((o) => o.setName('user').setDescription('Owner').setRequired(true))
  .addStringOption((o) => o.setName('server').setDescription('Server').setRequired(true).setAutocomplete(true)));

const channelOption = (o) => o.setName('channel').setDescription('Where to send (default: here)')
  .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);

const brandCommand = base('brand', 'Line colour, link and thumbnail (owner or developer)');
sub(brandCommand, 'set', 'Change the look of every embed', (s) => s
  .addStringOption((o) => o.setName('color').setDescription('Line colour, e.g. #5865F2'))
  .addAttachmentOption((o) => o.setName('thumbnail').setDescription('Thumbnail image (1 MB max)'))
  .addStringOption((o) => o.setName('link').setDescription('Link shown under the line').setMaxLength(100))
  .addStringOption((o) => o.setName('line').setDescription('Default: animated black and white')
    .addChoices({ name: 'Animated black and white', value: 'animated' }, { name: 'Solid line in your colour', value: 'solid' })));
sub(brandCommand, 'reset', 'Go back to the default look');

const guide = base('guide', 'Owner guides (owner or developer)');
const guideOption = (o) => o.setName('guide').setDescription('Which guide').setRequired(true).setAutocomplete(true);
const fileOption = (o) => o.setName('file').setDescription('A .txt or .md file (or leave empty to type it)');
const versionOption = (o) => o.setName('version').setDescription('Default: free')
  .addChoices({ name: 'Free', value: 'free' }, { name: 'Premium', value: 'premium' });
sub(guide, 'panel', 'Post a guides panel', (s) => s.addStringOption(versionOption).addChannelOption(channelOption));
sub(guide, 'add', 'Add a guide', (s) => s
  .addStringOption((o) => o.setName('name').setDescription('Guide name').setRequired(true).setMaxLength(60))
  .addStringOption(versionOption)
  .addStringOption((o) => o.setName('emoji').setDescription('One emoji (default: planet)').setMaxLength(60)));
sub(guide, 'content', 'Write what a guide says', (s) => s.addStringOption(guideOption).addAttachmentOption(fileOption));
sub(guide, 'remove', 'Delete a guide', (s) => s.addStringOption(guideOption));
sub(guide, 'intro', 'Change the text on a panel', (s) => s.addStringOption(versionOption).addAttachmentOption(fileOption));

const premium = base('premium', 'Premium guide access (owner or developer)');
const userOption = (o) => o.setName('user').setDescription('Member').setRequired(true);
sub(premium, 'setup', 'Choose the private premium channel and role', (s) => s
  .addChannelOption((o) => o.setName('channel').setDescription('Premium guides channel').setRequired(true)
    .addChannelTypes(ChannelType.GuildText))
  .addRoleOption((o) => o.setName('role').setDescription('Premium role').setRequired(true)));
sub(premium, 'grant', 'Give a member premium access', (s) => s.addUserOption(userOption));
sub(premium, 'revoke', 'Remove premium access', (s) => s.addUserOption(userOption));

const title = base('title', 'Titles on user cards');
const titleOption = (o) => o.setName('title').setDescription('Which title').setRequired(true).setAutocomplete(true);
const memberOption = (o) => o.setName('user').setDescription('Member').setRequired(true);
sub(title, 'create', 'Create a title (owner or developer)', (s) => s.addStringOption(
  (o) => o.setName('name').setDescription('Title name (custom emojis work)').setRequired(true).setMaxLength(100)));
sub(title, 'delete', 'Delete a title (owner or developer)', (s) => s.addStringOption(titleOption));
sub(title, 'give', 'Staff: give a title', (s) => s.addUserOption(memberOption).addStringOption(titleOption));
sub(title, 'take', 'Staff: take a title away', (s) => s.addUserOption(memberOption).addStringOption(titleOption));

const scam = base('scam', 'Verified scam records');
sub(scam, 'add', 'Staff: record a verified scam', (s) => s.addUserOption(memberOption));
sub(scam, 'remove', 'Remove a report (owner or developer)', (s) => s.addIntegerOption(
  (o) => o.setName('report').setDescription('Report number').setRequired(true).setMinValue(1)));

const prizeOption = (o) => o.setName('prize').setDescription('What they win').setRequired(true).setMaxLength(200);
const entryOptions = (s) => s
  .addIntegerOption((o) => o.setName('winners').setDescription('How many win (default 1)').setMinValue(1).setMaxValue(20))
  .addIntegerOption((o) => o.setName('messages').setDescription('Messages needed to enter').setMinValue(1))
  .addRoleOption((o) => o.setName('role').setDescription('Role needed to enter'))
  .addChannelOption(channelOption);
const pastOption = (o) => o.setName('giveaway').setDescription('Which one').setRequired(true).setAutocomplete(true);

const gw = base('gw', 'Giveaways (event hosts)');
sub(gw, 'start', 'Start a giveaway', (s) => entryOptions(s.addStringOption(prizeOption).addStringOption(
  (o) => o.setName('duration').setDescription('Like 10m, 2h or 1d12h').setRequired(true).setMaxLength(20))));
sub(gw, 'end', 'End a giveaway or drop now', (s) => s.addStringOption(pastOption));
sub(gw, 'reroll', 'Draw new winners for an ended giveaway', (s) => s.addStringOption(pastOption));

sub(gw, 'hostrole', 'Set the event host role (owner or developer)', (s) => s.addRoleOption(
  (o) => o.setName('role').setDescription('Event host role').setRequired(true)));

const drop = entryOptions(base('drop', 'Drop a prize: first to claim wins (event hosts)').addStringOption(prizeOption));

module.exports = [gw, drop, prefix, staffrole, settings, automod, thresholds, ticketpanel, userservers, brandCommand, guide, premium, title, scam, network]
  .map((command) => command.toJSON());
