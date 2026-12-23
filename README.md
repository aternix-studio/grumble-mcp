# grumble-mcp

Use [Grumble](https://grumble.gg) from your coding agent. Claude Code, Cursor, VS Code, Codex or any other agent that
speaks MCP can do what you can do in Grumble, as you: read your servers, channels, DMs and messages, search them, see
what's unread, keep an eye on channels, see your notifications, send, edit and delete messages and react, join voice or
mute you, set your status, make themes and cosmetics, and anything else you can do there, through the Grumble desktop
app on your computer.

It only talks to the Grumble app on the same computer. The first time it's used, Grumble asks you in its window what
it may do. You can take that back any time in Grumble's Settings, Authorised apps.

What it sends shows as sent by you. Messages and reactions go through the Grumble app's own code, so an encrypted
conversation's are sealed on your computer as yours are. It can't touch how you sign in, your password, your encryption
keys or deleting your account. If you'd rather send a message yourself, it can put one in the message box for you
instead. What it makes is saved as yours, seen only by you until you share it in Discover yourself.

## Set it up

You need the Grumble desktop app open and signed in, and Node.js 18 or later.

**Claude Code**

```sh
claude mcp add grumble -- npx -y grumble-mcp
```

**Cursor, VS Code, Codex and others**: add an MCP server that runs `npx -y grumble-mcp`. In an `mcp.json`:

```json
{"mcpServers": {"grumble": {"command": "npx", "args": ["-y", "grumble-mcp"]}}}
```

Then ask your agent something like "what's new in #general on Grumble?". The first time, look at Grumble's window and
press Allow.

## Tools

| Tool | What it does |
|---|---|
| `grumble_whoami` | Who's signed in, and what this tool may do |
| `grumble_servers` | Your servers |
| `grumble_channels` | A server's channels and categories, or your DMs with `"@me"` |
| `grumble_read` | The latest messages in a channel, thread, or DM (encrypted ones opened as you see them), or with `before`, further back; a forum's posts |
| `grumble_threads` | Lists threads inside any DM, group DM, text channel, or forum (with decrypted thread names) |
| `grumble_create_thread` / `grumble_edit_thread` | Starts a thread (optionally from a message with an opening reply) or renames/archives/locks one, sealing E2EE names automatically |
| `grumble_pins` / `grumble_pin` | Lists pinned messages (decrypted) or pins/unpins a message |
| `grumble_attachment` | A file on a message, opened as you see it: a picture to look at, a text file's words, anything else saved on your computer |
| `grumble_create_channel` / `grumble_edit_channel` / `grumble_delete_channel` | Creates, updates, or deletes channels and categories (auto-seals E2EE names/topics and creates channel keyrings) |
| `grumble_create_server` / `grumble_edit_server` | Creates a new server or updates server settings |
| `grumble_roles` / `grumble_manage_role` | Lists roles (decrypted) or creates, edits, and deletes roles (auto-seals E2EE role names) |
| `grumble_members` / `grumble_manage_member` | Lists/searches server members or sets nicknames, assigns/removes roles, times out, kicks, bans, or unbans |
| `grumble_invites` | Lists, creates, or revokes server/channel invites |
| `grumble_open_dm` | Opens or creates a DM or group DM and returns its `channel_id` |
| `grumble_open` | Shows a channel or DM in Grumble |
| `grumble_watch` | Starts or stops keeping new messages in a channel |
| `grumble_new_messages` | New messages in watched channels since last asked |
| `grumble_notifications` | Grumble's notifications since last asked |
| `grumble_voice` | Which voice channel you're in, who's there, muted or not |
| `grumble_join_voice` / `grumble_leave_voice` | Joins or leaves a voice channel |
| `grumble_set_voice` | Mutes or deafens you |
| `grumble_unread` | Conversations with messages you haven't read, mentions of you first |
| `grumble_search` | Searches a server's or a DM's messages (encrypted ones searched on your computer) |
| `grumble_send` | Sends a message as you, with a reply and files if you like |
| `grumble_edit` / `grumble_delete` | Changes or deletes a message of yours (or deletes anyone's where you manage messages) |
| `grumble_react` / `grumble_unreact` | Adds or takes off your reaction (`grumble_read` shows reactions, yours marked) |
| `grumble_request` | Anything else you can do, as a request to Grumble's API (settings, friends, servers, channels and the rest) |
| `grumble_draft` | Writes a message (and attaches files) in a conversation's message box, for you to send |
| `grumble_status` / `grumble_set_status` | Your status and custom status |
| `grumble_make_theme` | Makes a colour theme from five colours |
| `grumble_make_filter` | Makes a camera filter for calls |
| `grumble_make_cosmetic` | Makes an avatar decoration, nameplate, profile effect, app icon or camera background from a picture, fitted as it's worn |
| `grumble_my_creations` | Your themes, filters and cosmetics, and where each is at |
| `grumble_open_creation` | Shows one of yours in Grumble, to use it, change it or share it |

Making cosmetics? [grumble.gg/developers/cosmetics](https://grumble.gg/developers/cosmetics/) has each kind's size and
a prompt for it, and a skill that teaches your agent all of it.

## How it signs in

It connects to the Grumble app over the same local connection Discord's apps use, and asks you there. When you say
yes, it signs in with PKCE, without a client secret. Its token is kept on your computer, readable only by you, in
`~/.config/grumble-mcp` (`%APPDATA%\grumble-mcp` on Windows). Delete that folder to sign it out here too.

If you set it up before it could do some of these, Grumble asks you once about the new ones. Say no and it carries on
as it was.

## Settings

- `GRUMBLE_SERVER`: a Grumble server other than `https://chat.grumble.gg`.
- `GRUMBLE_CLIENT_ID`: your own application to sign in as (a public client: Developer Portal, OAuth2).

More in the [developer docs](https://grumble.gg/developers/docs/#coding-agents).
