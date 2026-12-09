/**
 * ro-sync — Roblox group roles -> Discord roles, in both directions.
 * Node 18+ / discord.js v14
 *
 * How it works:
 *   /link <roblox_username>   user links their Roblox account (checked via public API)
 *   /sync                     staff-only: run a full pass right now
 *   /map <groupRoleId> <discordRole>   staff-only: which Discord role a group rank maps to
 *   /unmap <groupRoleId>      staff-only
 *   /status                   show linked users and the current mapping
 *
 * A background pass runs every POLL_MINUTES and fixes roles for everyone linked.
 * No keys, no passwords: only the public Roblox API is used.
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const {
  Client, GatewayIntentBits, Events, SlashCommandBuilder,
  PermissionFlagsBits, EmbedBuilder
} = require('discord.js');

const STORE = path.join(__dirname, 'data.json');
const POLL_MINUTES = Number(process.env.POLL_MINUTES || 10);

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });

/* ---------------------------------------------------------------- */
/* storage: one JSON file, no native deps                            */
/* ---------------------------------------------------------------- */
function load() {
  if (!fs.existsSync(STORE)) return { links: {}, mapping: {} };
  return JSON.parse(fs.readFileSync(STORE, 'utf8'));
}
function save(data) {
  fs.writeFileSync(STORE, JSON.stringify(data, null, 2));
}

/* ---------------------------------------------------------------- */
/* Roblox public API                                                 */
/* ---------------------------------------------------------------- */
async function robloxUserByName(username) {
  const res = await fetch('https://users.roblox.com/v1/usernames/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ usernames: [username], excludeBannedUsers: true })
  });
  if (!res.ok) throw new Error('roblox users api ' + res.status);
  const data = await res.json();
  return data.data && data.data.length ? data.data[0] : null;
}

async function robloxRoles(robloxId, groupId) {
  const res = await fetch(`https://groups.roblox.com/v1/users/${robloxId}/groups/roles`);
  if (!res.ok) throw new Error('roblox groups api ' + res.status);
  const data = await res.json();
  const hit = (data.data || []).find(g => String(g.group.id) === String(groupId));
  return hit ? hit.role : null;
}

/* ---------------------------------------------------------------- */
/* the actual sync                                                   */
/* ---------------------------------------------------------------- */
async function syncMember(guild, discordId, robloxId, data) {
  const role = await robloxRoles(robloxId, process.env.ROBLOX_GROUP_ID);
  const member = await guild.members.fetch(discordId).catch(() => null);
  if (!member) return 'left the server';

  const wanted = role && data.mapping[role.id] ? data.mapping[role.id] : null;
  const managed = Object.values(data.mapping);

  const changes = [];
  for (const roleId of managed) {
    const has = member.roles.cache.has(roleId);
    if (roleId === wanted && !has) {
      await member.roles.add(roleId, 'ro-sync: group rank');
      changes.push('+' + roleId);
    }
    if (roleId !== wanted && has) {
      await member.roles.remove(roleId, 'ro-sync: group rank');
      changes.push('-' + roleId);
    }
  }
  return changes.length ? changes.join(' ') : 'up to date';
}

async function fullPass() {
  const data = load();
  for (const guild of client.guilds.cache.values()) {
    for (const [discordId, robloxId] of Object.entries(data.links)) {
      try {
        await syncMember(guild, discordId, robloxId, data);
      } catch (err) {
        console.error('sync failed for', discordId, err.message);
      }
    }
  }
}

/* ---------------------------------------------------------------- */
/* commands                                                          */
/* ---------------------------------------------------------------- */
const commands = [
  new SlashCommandBuilder()
    .setName('link')
    .setDescription('Link your Roblox account')
    .addStringOption(o => o.setName('username').setDescription('Roblox username').setRequired(true)),
  new SlashCommandBuilder()
    .setName('sync')
    .setDescription('Run a full role sync now')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
  new SlashCommandBuilder()
    .setName('map')
    .setDescription('Map a Roblox group rank to a Discord role')
    .addIntegerOption(o => o.setName('rank_id').setDescription('Roblox group role id').setRequired(true))
    .addRoleOption(o => o.setName('role').setDescription('Discord role').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
  new SlashCommandBuilder()
    .setName('unmap')
    .setDescription('Remove a rank mapping')
    .addIntegerOption(o => o.setName('rank_id').setDescription('Roblox group role id').setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles),
  new SlashCommandBuilder()
    .setName('status')
    .setDescription('Show linked users and the rank mapping')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
].map(c => c.toJSON());

client.once(Events.ClientReady, async () => {
  console.log('logged in as', client.user.tag);
  await client.application.commands.set(commands);
  await fullPass();
  setInterval(fullPass, POLL_MINUTES * 60 * 1000);
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  const data = load();

  try {
    if (interaction.commandName === 'link') {
      await interaction.deferReply({ ephemeral: true });
      const name = interaction.options.getString('username').trim();
      const user = await robloxUserByName(name);
      if (!user) return interaction.editReply(`No Roblox account named ${name}.`);

      data.links[interaction.user.id] = user.id;
      save(data);
      const role = await robloxRoles(user.id, process.env.ROBLOX_GROUP_ID).catch(() => null);
      return interaction.editReply(
        `Linked to ${user.name} (id ${user.id}). ` +
        (role ? `Current group rank: ${role.name} (id ${role.id}).` : 'This account is not in the group yet.')
      );
    }

    if (interaction.commandName === 'map') {
      data.mapping[interaction.options.getInteger('rank_id')] = interaction.options.getRole('role').id;
      save(data);
      return interaction.reply({ content: 'Mapping saved.', ephemeral: true });
    }

    if (interaction.commandName === 'unmap') {
      delete data.mapping[interaction.options.getInteger('rank_id')];
      save(data);
      return interaction.reply({ content: 'Mapping removed.', ephemeral: true });
    }

    if (interaction.commandName === 'sync') {
      await interaction.deferReply({ ephemeral: true });
      await fullPass();
      return interaction.editReply('Sync finished. Check the logs for details.');
    }

    if (interaction.commandName === 'status') {
      const lines = Object.entries(data.mapping).map(([rank, role]) => `rank ${rank} -> <@&${role}>`);
      return interaction.reply({
        embeds: [
          new EmbedBuilder()
            .setTitle('ro-sync status')
            .setDescription(
              `Linked users: **${Object.keys(data.links).length}**\n` +
              `Poll: every ${POLL_MINUTES} min\n\n` +
              (lines.length ? lines.join('\n') : 'No mappings yet. Use /map.')
            )
            .setColor(0x2b6cb0)
        ],
        ephemeral: true
      });
    }
  } catch (err) {
    console.error(err);
    const msg = 'Error: ' + err.message;
    if (interaction.deferred || interaction.replied) interaction.editReply(msg).catch(() => {});
    else interaction.reply({ content: msg, ephemeral: true }).catch(() => {});
  }
});

client.login(process.env.DISCORD_TOKEN);
