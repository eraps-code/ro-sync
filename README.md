# ro-sync

Discord bot that keeps server roles in sync with Roblox group ranks.

## Commands
- `/link <roblox_username>` - links a member's Roblox account (checked via the public Roblox API)
- `/map <rank_id> <role>` - maps a Roblox group rank to a Discord role
- `/unmap <rank_id>` - removes a mapping
- `/sync` - runs a full pass immediately
- `/status` - shows linked users and the current mapping

A background pass runs every `POLL_MINUTES` and fixes roles automatically.

## How it works

No API keys and no passwords. The bot only reads public Roblox endpoints:

- `users.roblox.com/v1/usernames/users` - username to user id
- `groups.roblox.com/v1/users/{id}/groups/roles` - group rank of a user

State is stored in a single `data.json` file, so there is no database to set up.

## Setup

Node 18+, discord.js v14.

```
npm install discord.js dotenv
node index.js
```

Environment variables:

| name | meaning |
|---|---|
| `DISCORD_TOKEN` | bot token |
| `ROBLOX_GROUP_ID` | id of the Roblox group |
| `POLL_MINUTES` | sync interval, default 10 |

The bot needs the **Manage Roles** permission and its role must sit above the roles it manages.
