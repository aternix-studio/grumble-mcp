// What a coding agent can do in Grumble through this tool: everything you let it do when Grumble asked you, as you
// (26 Nov: "mpc should be able to do EVERYTHING im able to do"). Sending, editing and deleting messages and reacting go
// through the desktop app's own code, so encrypted conversations stay encrypted; anything else is a request the app
// makes for you, but signing in, your password, deleting your account and your keys. A message can still be drafted
// in the box for you to send yourself.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {z} from "zod";

const KINDS = {0: "text", 1: "DM", 2: "voice", 3: "group DM", 4: "category", 5: "announcements", 10: "announcement thread", 11: "thread", 12: "private thread", 13: "stage", 15: "forum", 16: "media"};
const CHANNEL_KIND_TO_TYPE = {text: 0, voice: 2, category: 4, announcements: 5, stage: 13, forum: 15, media: 16};
const text = (t) => ({content: [{type: "text", text: t}]});
const nameOf = (u) => (u ? (u.global_name && u.global_name !== u.username ? `${u.global_name} (@${u.username})` : `@${u.username}`) : "someone");
const when = (iso) => (iso ? new Date(iso).toISOString().replace("T", " ").slice(0, 16) : "");

/** A message as a line: when, who, what (attached files with #index, reactions, and any attached thread). */
export function line(m) {
	const files = (m.attachments ?? []).map((a, i) => (a.filename ? `${a.filename} #${a.index ?? i}` : "")).filter(Boolean);
	const extra = files.length ? ` [attached: ${files.join(", ")}]` : "";
	const embeds = (m.embeds ?? []).length && !m.content ? " [a link or embed]" : "";
	// (its reactions, yours marked: 26 Nov)
	const reacted = (m.reactions ?? []).map((r) => `${r.emoji.id ? `${r.emoji.name}:${r.emoji.id}` : r.emoji.name} ${r.count}${r.me ? " (yours)" : ""}`);
	const reactions = reacted.length ? ` {${reacted.join(", ")}}` : "";
	const thread = m.thread
		? ` [thread: "${m.thread.name || "thread"}" (${m.thread.id}, ${m.thread.message_count ?? 0} ${m.thread.message_count === 1 ? "reply" : "replies"}${m.thread.archived ? ", archived" : ""})]`
		: "";
	return `[${when(m.timestamp)}] ${nameOf(m.author)}: ${m.content || ""}${extra}${embeds}${reactions}${thread}`.trim();
}

const MOST = 10 * 1024 * 1024;
const STATUS = {online: "online", idle: "idle", dnd: "on do not disturb", invisible: "invisible"};
const WHERE = {draft: "only yours", hidden: "hidden", pending: "waiting for the safety team's look", listed: "shared in Discover", rejected: "turned down"};
const TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".txt": "text/plain", ".md": "text/markdown", ".pdf": "application/pdf", ".mp4": "video/mp4", ".mp3": "audio/mpeg", ".zip": "application/zip", ".json": "application/json"};
const typeOf = (p) => TYPES[path.extname(p).toLowerCase()] ?? "application/octet-stream";
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "a colour as #rrggbb");
const notAllowed = (what) => `You didn't let this tool ${what}. Take it back in Grumble (Settings, Authorised apps) and allow it again to.`;

/** Each tool, on `server` (the MCP server), through `grumble` (the connection to the desktop app). */
export function registerTools(server, grumble) {
	// (a command Grumble's own, which an older Grumble doesn't know)
	const newer = (cmd, args, opts) =>
		grumble.ask(cmd, args, opts).catch((e) => {
			throw /Unknown command|Not supported/.test(e?.message ?? "") ? new Error("This needs a newer Grumble: update the app (it updates itself when it starts).") : e;
		});
	const can = async (scope) => {
		await grumble.conn();
		return grumble.may(scope);
	};
	const tool = (name, description, inputSchema, run, readOnly = true) =>
		server.registerTool(name, {description, inputSchema, annotations: {readOnlyHint: readOnly, openWorldHint: false}}, async (args) => {
			try {
				return await run(args ?? {});
			} catch (e) {
				return {...text(e instanceof Error ? e.message : String(e)), isError: true};
			}
		});
	const id = z.string().regex(/^\d+$/, "a Grumble id (digits)");

	tool("grumble_whoami", "Who's signed in to Grumble on this computer, and what this tool may do there.", {}, async () => {
		await grumble.conn();
		const g = grumble.granted;
		return text(`Signed in as ${nameOf(g?.user)} (id ${g?.user?.id}). This tool may: ${(g?.scopes ?? []).join(", ")}.`);
	});

	tool("grumble_servers", "Your Grumble servers: their ids and names.", {}, async () => {
		const {guilds} = await grumble.ask("GET_GUILDS");
		return text(guilds.length ? guilds.map((g) => `${g.id}  ${g.name}`).join("\n") : "You're in no servers.");
	});

	tool(
		"grumble_channels",
		'A server\'s channels and categories (ids, kinds, names, parent category and topic), or your DMs and group DMs with server_id "@me". To list threads inside any DM, text, or forum channel, use grumble_threads.',
		{server_id: z.union([id, z.literal("@me")]).describe('A server id from grumble_servers, or "@me" for your DMs')},
		async ({server_id}) => {
			const {channels} = await grumble.ask("GET_CHANNELS", {guild_id: server_id});
			return text(
				channels.length
					? channels
							.map((c) => `${c.id}  ${KINDS[c.type] ?? c.type}  ${c.name}${c.parent_id ? `  [cat ${c.parent_id}]` : ""}${c.topic ? ` — ${c.topic}` : ""}`)
							.join("\n")
					: "No channels.",
			);
		},
	);

	tool(
		"grumble_read",
		"The latest messages in a channel, thread, or DM (up to 50), oldest first, encrypted ones opened as you see them. Pass any thread id (from grumble_threads or [thread: ...] on a message) as channel_id to read a thread. On a forum or media channel, lists its posts. With before (a message id), reads further back.",
		{
			channel_id: id,
			limit: z.number().int().min(1).max(50).optional().describe("How many (30 if not said)"),
			before: id.optional().describe("Read the messages before this one (its id, shown in brackets in what this returns)"),
		},
		async ({channel_id, limit = 30, before}) => {
			if (!(await can("messages.read"))) return text(notAllowed("read messages"));
			const c = await grumble.ask("GET_CHANNEL", {channel_id, ...(before ? {before} : {})}, {timeout: 60_000});
			const msgs = (c.messages ?? []).slice(-limit);
			const head = `${KINDS[c.type] ?? "channel"} ${c.name ? `#${c.name}` : ""} (${c.id})`;
			// (a forum holds posts: each one's title and id, to read as a channel of its own)
			if (Array.isArray(c.threads))
				return text(
					c.threads.length
						? `${head}, its posts, newest first (read one with grumble_read and its id):\n${c.threads.map((t) => `${t.id}  ${t.name}  ${t.message_count} ${t.message_count === 1 ? "reply" : "replies"}${t.archived ? "  (closed)" : ""}`).join("\n")}`
						: `${head}: no posts.`,
				);
			return text(msgs.length ? `${head}\n${msgs.map((m) => `${line(m)} (${m.id})`).join("\n")}` : `${head}: no ${before ? "earlier " : ""}messages.`);
		},
	);

	tool(
		"grumble_threads",
		"Lists threads inside ANY channel — a DM, group DM, text channel, announcement channel, or forum — newest first, with encrypted thread names opened on this computer. Read any thread by passing its id to grumble_read.",
		{
			channel_id: id.describe("The parent channel, DM, group DM, or forum id"),
			archived: z.enum(["all", "active", "archived"]).optional().describe("Filter by state (all if not said)"),
			limit: z.number().int().min(1).max(25).optional().describe("How many (up to 25)"),
			offset: z.number().int().min(0).optional().describe("Pagination offset (0 if not said)"),
		},
		async ({channel_id, archived = "all", limit = 25, offset = 0}) => {
			if (!(await can("messages.read"))) return text(notAllowed("read messages"));
			const r = await newer("GET_THREADS", {channel_id, archived, limit, offset}, {timeout: 60_000});
			const list = r.threads ?? [];
			const where = r.channel_name ? `${r.channel_name} (${r.channel_id})` : r.channel_id;
			if (!list.length) return text(`No ${archived === "all" ? "" : `${archived} `}threads in ${where}.`);
			const rows = list.map((t) => `${t.id}  ${t.name || "(untitled)"}  ${t.message_count} ${t.message_count === 1 ? "reply" : "replies"}${t.archived ? "  (archived)" : ""}${t.locked ? "  (locked)" : ""}`);
			return text(`Threads in ${where} (${list.length} of ${r.total ?? list.length}, read any with grumble_read):\n${rows.join("\n")}`);
		},
	);

	tool(
		"grumble_create_thread",
		"Starts a new thread in a DM, group DM, text channel, or forum (optionally attached to a message_id and with an opening message). Encrypted server and DM thread names and opening messages are sealed automatically on your computer.",
		{
			channel_id: id.describe("The parent channel, DM, group DM, or forum id"),
			name: z.string().min(1).max(100).describe("The thread's title"),
			message_id: id.optional().describe("Optional message id in channel_id to branch the thread from"),
			content: z.string().max(4000).optional().describe("Optional opening message to post inside the new thread"),
			private: z.boolean().optional().describe("Make it a private thread (server channels only, when not attached to a message)"),
			auto_archive_duration: z.number().int().optional().describe("Minutes of inactivity before archiving (e.g. 60, 1440, 4320, 10080)"),
		},
		async ({channel_id, name, message_id, content, private: isPrivate, auto_archive_duration}) => {
			if (!(await can("messages.write"))) return text(notAllowed("send messages as you"));
			const r = await newer(
				"CREATE_THREAD",
				{
					channel_id,
					name,
					...(message_id ? {message_id} : {}),
					...(content ? {content} : {}),
					...(isPrivate !== undefined ? {private: isPrivate} : {}),
					...(auto_archive_duration !== undefined ? {auto_archive_duration} : {}),
				},
				{timeout: 60_000},
			);
			return text(`Created thread "${r.name}" (${r.id})${r.message_id ? ` and sent opening message (${r.message_id})` : ""}.`);
		},
		false,
	);

	tool(
		"grumble_edit_thread",
		"Renames, archives/unarchives, or locks/unlocks a thread (DM or server; encrypted names are sealed automatically).",
		{
			thread_id: id.describe("The thread's channel id"),
			name: z.string().min(1).max(100).optional().describe("New title"),
			archived: z.boolean().optional().describe("Archive (true) or reopen (false)"),
			locked: z.boolean().optional().describe("Lock (true) or unlock (false)"),
			auto_archive_duration: z.number().int().optional().describe("Minutes before auto-archive"),
		},
		async ({thread_id, name, archived, locked, auto_archive_duration}) => {
			if (!(await can("act"))) return text(notAllowed("act as you"));
			const body = {
				...(name !== undefined ? {name} : {}),
				...(archived !== undefined ? {archived} : {}),
				...(locked !== undefined ? {locked} : {}),
				...(auto_archive_duration !== undefined ? {auto_archive_duration} : {}),
			};
			if (!Object.keys(body).length) return text("Nothing to change.");
			await newer("API_REQUEST", {method: "PATCH", path: `/channels/${thread_id}`, body}, {timeout: 60_000});
			return text(`Updated thread (${thread_id}).`);
		},
		false,
	);

	tool(
		"grumble_pins",
		"Lists pinned messages in a channel, thread, or DM (encrypted messages opened as you see them).",
		{channel_id: id},
		async ({channel_id}) => {
			if (!(await can("messages.read"))) return text(notAllowed("read messages"));
			const r = await newer("GET_PINS", {channel_id}, {timeout: 60_000});
			const msgs = r.messages ?? [];
			const where = r.channel_name ? `${r.channel_name} (${r.channel_id})` : r.channel_id;
			return text(msgs.length ? `Pinned in ${where}:\n${msgs.map((m) => `${line(m)} (${m.id})`).join("\n")}` : `No pinned messages in ${where}.`);
		},
	);

	tool(
		"grumble_pin",
		"Pins or unpins a message in a channel, thread, or DM.",
		{
			channel_id: id,
			message_id: id,
			unpin: z.boolean().optional().describe("Set true to unpin instead of pin"),
		},
		async ({channel_id, message_id, unpin = false}) => {
			if (!(await can("act"))) return text(notAllowed("act as you"));
			await newer("API_REQUEST", {method: unpin ? "DELETE" : "PUT", path: `/channels/${channel_id}/pins/${message_id}`}, {timeout: 60_000});
			return text(unpin ? "Unpinned." : "Pinned.");
		},
		false,
	);

	tool(
		"grumble_attachment",
		"A file attached to a message, as you'd see it in Grumble (an encrypted one opened on your computer): a picture comes back to look at, a text file as its words, anything else saved on this computer and its path given. index is its place among the message's files (grumble_read shows each as #0, #1...).",
		{
			channel_id: id,
			message_id: id,
			index: z.number().int().min(0).max(9).optional().describe("Which of the message's files, from 0 (0 if not said)"),
		},
		async ({channel_id, message_id, index = 0}) => {
			if (!(await can("messages.read"))) return text(notAllowed("read messages"));
			const f = await newer("GET_ATTACHMENT", {channel_id, message_id, index}, {timeout: 120_000});
			const type = f.content_type ?? "application/octet-stream";
			const about = `${f.filename} (${type}, ${f.size < 1024 ? `${f.size} bytes` : `${Math.round(f.size / 1024)} KB`})`;
			// a picture, to look at (the kinds agents can see)
			if (/^image\/(png|jpeg|gif|webp)$/.test(type)) return {content: [{type: "text", text: about}, {type: "image", data: f.data, mimeType: type}]};
			// words, as words (the first hundred thousand characters)
			if (/^text\/|json|xml|javascript|csv|yaml|markdown/.test(type)) {
				const words = Buffer.from(f.data, "base64").toString("utf8");
				return text(`${about}:\n${words.slice(0, 100_000)}${words.length > 100_000 ? "\n(cut short)" : ""}`);
			}
			// anything else: on this computer, readable only by you
			const dir = path.join(os.tmpdir(), "grumble-mcp", message_id);
			await fs.mkdir(dir, {recursive: true, mode: 0o700});
			const at = path.join(dir, path.basename(f.filename || `file-${index}`));
			await fs.writeFile(at, Buffer.from(f.data, "base64"), {mode: 0o600});
			return text(`${about}, saved at ${at}`);
		},
	);

	tool("grumble_unread", "The conversations with messages you haven't read: mentions of you first, then the newest.", {}, async () => {
		const {channels} = await newer("GET_UNREAD");
		if (!channels.length) return text("Nothing unread.");
		return text(
			channels
				.map((c) => `${c.id}  ${c.guild_name ? `${c.guild_name} #${c.name}` : c.name}${c.mentions ? `  ${c.mentions} mention${c.mentions === 1 ? "" : "s"}` : ""}${c.muted ? "  (muted)" : ""}`)
				.join("\n"),
		);
	});

	tool(
		"grumble_search",
		'Searches messages in a server (all its channels, or one with channel_id) or a DM, 25 a page, newest first. Encrypted ones are searched on your computer by Grumble. The words can use Grumble\'s filters: from:name, has:image (link, file, video...), before:2026-11-01, after:, during:.',
		{
			query: z.string().min(1).describe("What to look for, with any filters"),
			server_id: id.optional().describe("A server to search"),
			channel_id: id.optional().describe("A channel in that server, or a DM, to search just that"),
			page: z.number().int().min(0).optional().describe("Which page of results, from 0"),
		},
		async ({query, server_id, channel_id, page = 0}) => {
			if (!(await can("messages.read"))) return text(notAllowed("read messages"));
			const r = await newer("SEARCH_MESSAGES", {query, guild_id: server_id, channel_id, page}, {timeout: 60_000});
			if (!r.messages.length) return text("Nothing found.");
			return text(`${r.total} found (page ${page + 1} of ${Math.max(1, Math.ceil(r.total / 25))}):\n${r.messages.map((m) => `${m.channel_name ? `#${m.channel_name} ` : ""}${line(m)} (${m.id} in ${m.channel_id})`).join("\n")}`);
		},
	);

	tool(
		"grumble_draft",
		"Writes a message for you to send: opens the channel or DM in Grumble and puts the words (and any files) in its message box, after whatever's there. It's never sent until you send it yourself.",
		{
			channel_id: id,
			content: z.string().max(4000).optional().describe("The message's words"),
			files: z.array(z.string()).max(10).optional().describe("Paths of files on this computer to attach (10 MB at most in all)"),
		},
		async ({channel_id, content = "", files = []}) => {
			if (!(await can("messages.draft"))) return text(notAllowed("draft messages"));
			const attached = [];
			let total = 0;
			for (const p of files) {
				const data = await fs.readFile(p);
				total += data.length;
				if (total > MOST) return text("Those files are too big together (10 MB at most).");
				attached.push({name: path.basename(p), type: typeOf(p), data: data.toString("base64")});
			}
			await newer("DRAFT_MESSAGE", {channel_id, content, files: attached}, {timeout: 60_000});
			return text(`It's in the message box in Grumble${attached.length ? `, with ${attached.length} file${attached.length === 1 ? "" : "s"}` : ""}, for you to send.`);
		},
		false,
	);

	// ---- acting as you (26 Nov: "mpc should be able to do EVERYTHING im able to do")

	/** Files on this computer, as the app takes them. */
	const filesOf = async (files) => {
		const attached = [];
		let total = 0;
		for (const p of files) {
			const data = await fs.readFile(p);
			total += data.length;
			if (total > MOST) throw new Error("Those files are too big together (10 MB at most).");
			attached.push({name: path.basename(p), type: typeOf(p), data: data.toString("base64")});
		}
		return attached;
	};
	const emoji = z.string().min(1).max(100).describe('The emoji itself (e.g. "✅"), or a server\'s as name:id');

	tool(
		"grumble_send",
		"Sends a message as you, in a channel, thread or DM (encrypted ones sealed on your computer by Grumble, as when you send one): its words, a reply to a message, and files.",
		{
			channel_id: id,
			content: z.string().max(4000).optional().describe("The message's words"),
			reply_to: id.optional().describe("The id of the message it answers"),
			files: z.array(z.string()).max(10).optional().describe("Paths of files on this computer to attach (10 MB at most in all)"),
		},
		async ({channel_id, content = "", reply_to, files = []}) => {
			if (!(await can("messages.write"))) return text(notAllowed("send messages as you"));
			const r = await newer("SEND_MESSAGE", {channel_id, content, ...(reply_to ? {reply_to} : {}), files: await filesOf(files)}, {timeout: 120_000});
			return text(`Sent${r.message_id ? ` (${r.message_id})` : ""}.`);
		},
		false,
	);

	tool(
		"grumble_edit",
		"Changes the words of a message of yours (sealed again if it's encrypted).",
		{channel_id: id, message_id: id, content: z.string().min(1).max(4000).describe("Its new words")},
		async ({channel_id, message_id, content}) => {
			if (!(await can("messages.write"))) return text(notAllowed("edit messages as you"));
			await newer("EDIT_MESSAGE", {channel_id, message_id, content}, {timeout: 60_000});
			return text("Edited.");
		},
		false,
	);

	tool(
		"grumble_delete",
		"Deletes a message: yours, or anyone's where you may manage messages. It can't be undone.",
		{channel_id: id, message_id: id},
		async ({channel_id, message_id}) => {
			if (!(await can("messages.write"))) return text(notAllowed("delete messages as you"));
			await newer("DELETE_MESSAGE", {channel_id, message_id}, {timeout: 60_000});
			return text("Deleted.");
		},
		false,
	);

	tool(
		"grumble_react",
		"Adds your reaction to a message, as clicking an emoji under it does (nothing changes if it's already yours). grumble_read shows each message's reactions, yours marked.",
		{channel_id: id, message_id: id, emoji},
		async ({channel_id, message_id, emoji}) => {
			if (!(await can("messages.write"))) return text(notAllowed("react as you"));
			const r = await newer("ADD_REACTION", {channel_id, message_id, emoji}, {timeout: 60_000});
			return text(r.changed ? `Reacted ${emoji}.` : `Your ${emoji} was already there.`);
		},
		false,
	);

	tool(
		"grumble_unreact",
		"Takes your reaction off a message.",
		{channel_id: id, message_id: id, emoji},
		async ({channel_id, message_id, emoji}) => {
			if (!(await can("messages.write"))) return text(notAllowed("react as you"));
			const r = await newer("REMOVE_REACTION", {channel_id, message_id, emoji}, {timeout: 60_000});
			return text(r.changed ? `Took your ${emoji} off.` : `There was no ${emoji} of yours on it.`);
		},
		false,
	);

	// ---- channel, category, server, role, member, invite & DM management (auto-seals & unseals E2EE in the desktop app)

	tool(
		"grumble_create_channel",
		"Creates a channel or category in a server. In encrypted servers, the name/topic are sealed automatically and the channel's E2EE keyring is created immediately.",
		{
			server_id: id.describe("The server id from grumble_servers"),
			name: z.string().min(1).max(100).describe("Channel or category name"),
			kind: z.enum(["text", "voice", "category", "announcements", "stage", "forum", "media"]).optional().describe("Channel kind (text if not said)"),
			topic: z.string().max(1024).optional().describe("Channel topic/description"),
			parent_id: id.optional().describe("Category id to place this channel inside"),
			nsfw: z.boolean().optional(),
			rate_limit_per_user: z.number().int().min(0).max(21600).optional().describe("Slowmode seconds"),
			user_limit: z.number().int().min(0).max(99).optional().describe("Max users (voice/stage)"),
		},
		async ({server_id, name, kind = "text", topic, parent_id, nsfw, rate_limit_per_user, user_limit}) => {
			if (!(await can("act"))) return text(notAllowed("act as you"));
			const body = {
				name,
				type: CHANNEL_KIND_TO_TYPE[kind],
				...(topic !== undefined ? {topic} : {}),
				...(parent_id !== undefined ? {parent_id} : {}),
				...(nsfw !== undefined ? {nsfw} : {}),
				...(rate_limit_per_user !== undefined ? {rate_limit_per_user} : {}),
				...(user_limit !== undefined ? {user_limit} : {}),
			};
			const {data} = await newer("API_REQUEST", {method: "POST", path: `/guilds/${server_id}/channels`, body}, {timeout: 60_000});
			return text(`Created ${kind} channel "${data?.name ?? name}" (${data?.id ?? "?"}).`);
		},
		false,
	);

	tool(
		"grumble_edit_channel",
		"Edits a channel or category's name, topic, parent category, position, slowmode, NSFW flag, or voice user limit (auto-seals E2EE names/topics in encrypted servers).",
		{
			channel_id: id,
			name: z.string().min(1).max(100).optional(),
			topic: z.string().max(1024).nullable().optional(),
			parent_id: id.nullable().optional().describe("Category id, or null to uncategorise"),
			position: z.number().int().min(0).optional(),
			nsfw: z.boolean().optional(),
			rate_limit_per_user: z.number().int().min(0).max(21600).optional(),
			user_limit: z.number().int().min(0).max(99).optional(),
		},
		async ({channel_id, name, topic, parent_id, position, nsfw, rate_limit_per_user, user_limit}) => {
			if (!(await can("act"))) return text(notAllowed("act as you"));
			const body = {
				...(name !== undefined ? {name} : {}),
				...(topic !== undefined ? {topic} : {}),
				...(parent_id !== undefined ? {parent_id} : {}),
				...(position !== undefined ? {position} : {}),
				...(nsfw !== undefined ? {nsfw} : {}),
				...(rate_limit_per_user !== undefined ? {rate_limit_per_user} : {}),
				...(user_limit !== undefined ? {user_limit} : {}),
			};
			if (!Object.keys(body).length) return text("Nothing to change.");
			await newer("API_REQUEST", {method: "PATCH", path: `/channels/${channel_id}`, body}, {timeout: 60_000});
			return text(`Updated channel (${channel_id}).`);
		},
		false,
	);

	tool(
		"grumble_delete_channel",
		"Deletes a channel, category, or thread. Cannot be undone.",
		{channel_id: id},
		async ({channel_id}) => {
			if (!(await can("act"))) return text(notAllowed("act as you"));
			await newer("API_REQUEST", {method: "DELETE", path: `/channels/${channel_id}`}, {timeout: 60_000});
			return text(`Deleted channel (${channel_id}).`);
		},
		false,
	);

	tool(
		"grumble_create_server",
		"Creates a new Grumble server owned by you and waits until it's ready to use.",
		{name: z.string().min(2).max(100).describe("The server's name")},
		async ({name}) => {
			if (!(await can("act"))) return text(notAllowed("act as you"));
			const {data} = await newer("API_REQUEST", {method: "POST", path: "/guilds", body: {name}}, {timeout: 60_000});
			return text(`Created server "${data?.name ?? name}" (${data?.id ?? "?"}).`);
		},
		false,
	);

	tool(
		"grumble_edit_server",
		"Updates a server's name, description, system channel, verification level, or default notification level.",
		{
			server_id: id,
			name: z.string().min(2).max(100).optional(),
			description: z.string().max(300).nullable().optional(),
			system_channel_id: id.nullable().optional(),
			verification_level: z.number().int().min(0).max(4).optional(),
			default_message_notifications: z.number().int().min(0).max(1).optional().describe("0 = all messages, 1 = mentions only"),
		},
		async ({server_id, name, description, system_channel_id, verification_level, default_message_notifications}) => {
			if (!(await can("act"))) return text(notAllowed("act as you"));
			const body = {
				...(name !== undefined ? {name} : {}),
				...(description !== undefined ? {description} : {}),
				...(system_channel_id !== undefined ? {system_channel_id} : {}),
				...(verification_level !== undefined ? {verification_level} : {}),
				...(default_message_notifications !== undefined ? {default_message_notifications} : {}),
			};
			if (!Object.keys(body).length) return text("Nothing to change.");
			await newer("API_REQUEST", {method: "PATCH", path: `/guilds/${server_id}`, body}, {timeout: 60_000});
			return text(`Updated server (${server_id}).`);
		},
		false,
	);

	tool(
		"grumble_roles",
		"Lists a server's roles (ids, decrypted names, colours, positions, hoist/mentionable flags, and permission bitfields).",
		{server_id: id},
		async ({server_id}) => {
			if (!(await can("act"))) return text(notAllowed("act as you"));
			const {data} = await newer("API_REQUEST", {method: "GET", path: `/guilds/${server_id}/roles`}, {timeout: 60_000});
			const list = Array.isArray(data) ? [...data].sort((a, b) => (b.position ?? 0) - (a.position ?? 0)) : [];
			if (!list.length) return text("No roles.");
			return text(
				list
					.map((r) => {
						const col = r.color ? ` #${Number(r.color).toString(16).padStart(6, "0")}` : "";
						const flags = [r.hoist ? "hoisted" : "", r.mentionable ? "mentionable" : ""].filter(Boolean).join(", ");
						return `${r.id}  ${r.name}${col}${flags ? `  (${flags})` : ""}  perms=${r.permissions ?? "0"}`;
					})
					.join("\n"),
			);
		},
	);

	tool(
		"grumble_manage_role",
		"Creates, edits, or deletes a role in a server (auto-seals E2EE role names in encrypted servers).",
		{
			action: z.enum(["create", "edit", "delete"]),
			server_id: id,
			role_id: id.optional().describe("Required for edit and delete"),
			name: z.string().min(1).max(100).optional(),
			color: z.union([z.number().int().min(0).max(0xffffff), hex]).optional().describe("Hex colour #rrggbb or integer"),
			permissions: z.string().regex(/^\d+$/).optional().describe("Decimal permission bitfield string"),
			hoist: z.boolean().optional().describe("Display role separately in member list"),
			mentionable: z.boolean().optional(),
		},
		async ({action, server_id, role_id, name, color, permissions, hoist, mentionable}) => {
			if (!(await can("act"))) return text(notAllowed("act as you"));
			const colorInt = typeof color === "string" ? parseInt(color.slice(1), 16) : color;
			if (action === "delete") {
				if (!role_id) return text("role_id is required to delete a role.");
				await newer("API_REQUEST", {method: "DELETE", path: `/guilds/${server_id}/roles/${role_id}`}, {timeout: 60_000});
				return text(`Deleted role (${role_id}).`);
			}
			const body = {
				...(name !== undefined ? {name} : {}),
				...(colorInt !== undefined ? {color: colorInt} : {}),
				...(permissions !== undefined ? {permissions} : {}),
				...(hoist !== undefined ? {hoist} : {}),
				...(mentionable !== undefined ? {mentionable} : {}),
			};
			if (action === "create") {
				const {data} = await newer("API_REQUEST", {method: "POST", path: `/guilds/${server_id}/roles`, body}, {timeout: 60_000});
				return text(`Created role "${data?.name ?? name ?? "new role"}" (${data?.id ?? "?"}).`);
			}
			if (!role_id) return text("role_id is required to edit a role.");
			await newer("API_REQUEST", {method: "PATCH", path: `/guilds/${server_id}/roles/${role_id}`, body}, {timeout: 60_000});
			return text(`Updated role (${role_id}).`);
		},
		false,
	);

	tool(
		"grumble_members",
		"Lists or searches members in a server (user ids, usernames, decrypted nicknames, and role ids).",
		{
			server_id: id,
			query: z.string().max(100).optional().describe("Optional username/display-name search"),
			limit: z.number().int().min(1).max(100).optional().describe("How many (50 if not said)"),
		},
		async ({server_id, query, limit = 50}) => {
			if (!(await can("act"))) return text(notAllowed("act as you"));
			const p = query?.trim()
				? `/guilds/${server_id}/members/search?query=${encodeURIComponent(query.trim())}&limit=${limit}`
				: `/guilds/${server_id}/members?limit=${limit}`;
			const {data} = await newer("API_REQUEST", {method: "GET", path: p}, {timeout: 60_000});
			const list = Array.isArray(data) ? data : [];
			if (!list.length) return text("No members found.");
			return text(
				list
					.map((m) => {
						const u = m.user;
						const nick = m.nick ? ` [nick: ${m.nick}]` : "";
						const roles = (m.roles ?? []).length ? `  roles=[${m.roles.join(",")}]` : "";
						return `${u?.id ?? "?"}  ${nameOf(u)}${nick}${roles}`;
					})
					.join("\n"),
			);
		},
	);

	tool(
		"grumble_manage_member",
		"Manages a server member: set nickname, assign/remove a role, timeout (minutes, or 0 to clear), kick, ban, or unban (auto-seals E2EE nicknames).",
		{
			server_id: id,
			user_id: z.union([id, z.literal("@me")]).describe('Member user id, or "@me" for your own nickname'),
			action: z.enum(["update", "add_role", "remove_role", "kick", "ban", "unban"]).optional().describe("What to do (update if not said)"),
			nick: z.string().max(32).nullable().optional().describe("New nickname, or null to clear (for action=update)"),
			role_id: id.optional().describe("Role id (required for add_role / remove_role)"),
			timeout_minutes: z.number().int().min(0).max(40320).optional().describe("Timeout duration in minutes, or 0 to clear (for action=update)"),
			delete_message_seconds: z.number().int().min(0).max(604800).optional().describe("Seconds of recent messages to delete on ban"),
		},
		async ({server_id, user_id, action = "update", nick, role_id, timeout_minutes, delete_message_seconds}) => {
			if (!(await can("act"))) return text(notAllowed("act as you"));
			if (action === "add_role" || action === "remove_role") {
				if (!role_id) return text("role_id is required.");
				await newer("API_REQUEST", {method: action === "add_role" ? "PUT" : "DELETE", path: `/guilds/${server_id}/members/${user_id}/roles/${role_id}`}, {timeout: 60_000});
				return text(action === "add_role" ? `Added role ${role_id} to ${user_id}.` : `Removed role ${role_id} from ${user_id}.`);
			}
			if (action === "kick") {
				await newer("API_REQUEST", {method: "DELETE", path: `/guilds/${server_id}/members/${user_id}`}, {timeout: 60_000});
				return text(`Kicked ${user_id}.`);
			}
			if (action === "ban") {
				const body = delete_message_seconds ? {delete_message_seconds} : {};
				await newer("API_REQUEST", {method: "PUT", path: `/guilds/${server_id}/bans/${user_id}`, body}, {timeout: 60_000});
				return text(`Banned ${user_id}.`);
			}
			if (action === "unban") {
				await newer("API_REQUEST", {method: "DELETE", path: `/guilds/${server_id}/bans/${user_id}`}, {timeout: 60_000});
				return text(`Unbanned ${user_id}.`);
			}
			const body = {
				...(nick !== undefined ? {nick} : {}),
				...(timeout_minutes !== undefined
					? {communication_disabled_until: timeout_minutes === 0 ? null : new Date(Date.now() + timeout_minutes * 60_000).toISOString()}
					: {}),
			};
			if (!Object.keys(body).length) return text("Nothing to update.");
			await newer("API_REQUEST", {method: "PATCH", path: `/guilds/${server_id}/members/${user_id}`, body}, {timeout: 60_000});
			return text(`Updated member ${user_id}.`);
		},
		false,
	);

	tool(
		"grumble_invites",
		"Lists a server's or channel's invites, creates a new invite for a channel, or revokes an invite by code.",
		{
			action: z.enum(["list", "create", "delete"]),
			server_id: id.optional().describe("Server id (for action=list across the whole server)"),
			channel_id: id.optional().describe("Channel id (for action=create, or action=list for one channel)"),
			code: z.string().min(2).max(64).optional().describe("Invite code (required for action=delete)"),
			max_age: z.number().int().min(0).max(604800).optional().describe("Expiry in seconds (0 = never)"),
			max_uses: z.number().int().min(0).max(100).optional().describe("Max uses (0 = unlimited)"),
			temporary: z.boolean().optional(),
		},
		async ({action, server_id, channel_id, code, max_age = 0, max_uses = 0, temporary = false}) => {
			if (!(await can("act"))) return text(notAllowed("act as you"));
			if (action === "create") {
				if (!channel_id) return text("channel_id is required to create an invite.");
				const {data} = await newer("API_REQUEST", {method: "POST", path: `/channels/${channel_id}/invites`, body: {max_age, max_uses, temporary}}, {timeout: 60_000});
				return text(`Created invite: ${data?.code ?? "?"} (https://grumble.gg/invite/${data?.code ?? ""})`);
			}
			if (action === "delete") {
				if (!code) return text("code is required to delete an invite.");
				await newer("API_REQUEST", {method: "DELETE", path: `/invites/${encodeURIComponent(code)}`}, {timeout: 60_000});
				return text(`Revoked invite ${code}.`);
			}
			const p = channel_id ? `/channels/${channel_id}/invites` : server_id ? `/guilds/${server_id}/invites` : null;
			if (!p) return text("Give server_id or channel_id to list invites.");
			const {data} = await newer("API_REQUEST", {method: "GET", path: p}, {timeout: 60_000});
			const list = Array.isArray(data) ? data : [];
			return text(list.length ? list.map((i) => `${i.code}  channel=${i.channel?.id ?? "?"}  uses=${i.uses ?? 0}/${i.max_uses || "∞"}`).join("\n") : "No invites.");
		},
		false,
	);

	tool(
		"grumble_open_dm",
		"Opens (or creates) a DM or group DM with one or more users, returning its channel_id for grumble_read, grumble_send, or grumble_threads.",
		{user_ids: z.array(id).min(1).max(10).describe("User id(s) to open a DM or group DM with")},
		async ({user_ids}) => {
			if (!(await can("act"))) return text(notAllowed("act as you"));
			const body = user_ids.length === 1 ? {recipient_id: user_ids[0], recipients: user_ids} : {recipients: user_ids};
			const {data} = await newer("API_REQUEST", {method: "POST", path: "/users/@me/channels", body}, {timeout: 60_000});
			return text(`DM channel ready (${data?.id ?? "?"}).`);
		},
		false,
	);

	tool(
		"grumble_request",
		"Anything else you can do in Grumble, as you: a request to Grumble's API (Discord's shapes, docs at grumble.gg/developers/docs), made by the desktop app for you. Name/topic/role/member/event/AutoMod/DM-thread writes are sealed automatically for E2EE (and new encrypted channels get their keyring), and encrypted GET responses for channels, threads (/channels/{id}/threads/search), roles, members, and AutoMod rules are opened automatically. Never your keys, signing in, your password or deleting your account. Messages and reactions go through grumble_send and grumble_react.",
		{
			method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
			path: z.string().min(2).max(500).describe("The API path, e.g. /users/@me or /channels/{id}/threads/search"),
			body: z.record(z.string(), z.unknown()).optional().describe("The JSON body, if any"),
		},
		async ({method, path: at, body}) => {
			if (!(await can("act"))) return text(notAllowed("act as you"));
			const r = await newer("API_REQUEST", {method, path: at, ...(body ? {body} : {})}, {timeout: 120_000});
			return text(r.data === null || r.data === undefined ? "Done." : JSON.stringify(r.data, null, 1).slice(0, 100_000));
		},
		false,
	);

	tool("grumble_status", "Your status in Grumble (online, idle, do not disturb or invisible) and your custom status.", {}, async () => {
		const s = await newer("GET_STATUS");
		return text(`You're ${STATUS[s.status] ?? s.status}${s.custom_status?.text ? `, with "${s.custom_status.text}"` : ""}.`);
	});

	tool(
		"grumble_set_status",
		'Sets your status (online, idle, dnd for do not disturb, invisible) and your custom status (its words, or "" to clear it).',
		{
			status: z.enum(["online", "idle", "dnd", "invisible"]).optional(),
			custom_status: z.string().max(128).optional().describe('Your custom status\'s words, "" to clear it'),
			emoji: z.string().max(32).optional().describe("An emoji to go with it"),
		},
		async ({status, custom_status, emoji}) => {
			if (!(await can("rpc.status.write"))) return text(notAllowed("set your status"));
			const s = await newer("SET_STATUS", {...(status ? {status} : {}), ...(custom_status === undefined ? {} : {custom_status, emoji})});
			return text(`You're ${STATUS[s.status] ?? s.status}${s.custom_status?.text ? `, with "${s.custom_status.text}"` : ""}.`);
		},
		false,
	);

	// ---- themes and cosmetics (grumble.gg/developers/cosmetics has each kind's prompt and the skill)

	const made = (c) => `Made "${c.name}" (${c.kind}, ${c.id}), saved as yours: only you see it. Use grumble_open_creation to show it in Grumble, where you can wear or use it, change it, and share it in Discover.`;
	tool(
		"grumble_make_theme",
		"Makes a colour theme, saved as yours (only you see it until you share it). Five colours, #rrggbb: background (the chat, the biggest area), panel (the column beside it), rail (the strip of server icons, usually darkest), text (readable on the background), accent (buttons and highlights). Grumble keeps the text readable whatever you pick.",
		{
			name: z.string().min(2).max(40),
			description: z.string().max(300).optional(),
			colors: z.object({accent: hex, background: hex, panel: hex, rail: hex, text: hex}),
		},
		async ({name, description = "", colors}) => {
			if (!(await can("creations.write"))) return text(notAllowed("make themes and cosmetics"));
			return text(made(await newer("CREATE_CREATION", {kind: "theme", name, description, colors})));
		},
		false,
	);

	tool(
		"grumble_make_filter",
		"Makes a camera filter for calls, saved as yours. Settings from -1 to 1 (0 changes nothing): exposure, contrast, saturation, warmth (+ warmer), tint (+ magenta); from 0 to 1: fade, vignette, tone (how much shadows and highlights are tinted); shadows and highlights are #rrggbb. Small changes go a long way: faces should look natural.",
		{
			name: z.string().min(2).max(40),
			description: z.string().max(300).optional(),
			settings: z.object({
				exposure: z.number().min(-1).max(1).optional(),
				contrast: z.number().min(-1).max(1).optional(),
				saturation: z.number().min(-1).max(1).optional(),
				warmth: z.number().min(-1).max(1).optional(),
				tint: z.number().min(-1).max(1).optional(),
				fade: z.number().min(0).max(1).optional(),
				vignette: z.number().min(0).max(1).optional(),
				tone: z.number().min(0).max(1).optional(),
				shadows: hex.optional(),
				highlights: hex.optional(),
			}),
		},
		async ({name, description = "", settings}) => {
			if (!(await can("creations.write"))) return text(notAllowed("make themes and cosmetics"));
			return text(made(await newer("CREATE_CREATION", {kind: "filter", name, description, settings})));
		},
		false,
	);

	tool(
		"grumble_make_cosmetic",
		"Makes a cosmetic from a picture on this computer (PNG, JPEG, GIF or WebP, 10 MB at most), saved as yours. Grumble cuts it to the kind's shape around its middle and scales it: decoration 320x320 (drawn around the avatar, whose circle is the middle 83% across: keep that see-through), nameplate 600x150 (behind a name, which sits over the left half), effect 450x600 (over the whole profile card, mostly see-through, detail at the edges), icon a 1024 square (the app's icon; corners are rounded off), backdrop 1920x1080 (behind you in calls; you cover the middle and bottom). For a decoration or effect, a flat pure green (#00FF00) background is cut out; real transparency is better if you can make it. Moving GIFs and WebPs are kept as they are.",
		{
			kind: z.enum(["decoration", "nameplate", "effect", "icon", "backdrop"]),
			name: z.string().min(2).max(40),
			description: z.string().max(300).optional(),
			file: z.string().describe("The picture's path on this computer"),
		},
		async ({kind, name, description = "", file}) => {
			if (!(await can("creations.write"))) return text(notAllowed("make themes and cosmetics"));
			const type = typeOf(file);
			if (!/^image\/(png|jpeg|gif|webp)$/.test(type)) return text("The picture has to be a PNG, JPEG, GIF or WebP.");
			const data = await fs.readFile(file);
			if (data.length > MOST) return text("That picture is too big (10 MB at most).");
			const image = `data:${type};base64,${data.toString("base64")}`;
			return text(made(await newer("CREATE_CREATION", {kind, name, description, image}, {timeout: 120_000})));
		},
		false,
	);

	tool("grumble_my_creations", "Your themes, filters and cosmetics: their ids, kinds, names and where each is at (draft, waiting for the safety team's look, shared, turned down).", {}, async () => {
		if (!(await can("creations.write"))) return text(notAllowed("make themes and cosmetics"));
		const {creations} = await newer("GET_CREATIONS");
		if (!creations.length) return text("You haven't made any yet.");
		return text(creations.map((c) => `${c.id}  ${c.kind}  ${c.name}  (${WHERE[c.status] ?? c.status}${c.taken_out ? ", taken out by the safety team" : ""}${c.review_note ? `: ${c.review_note}` : ""})`).join("\n"));
	});

	tool(
		"grumble_open_creation",
		"Shows one of your themes, filters or cosmetics in Grumble's window, where you can use or wear it, change it, and share it in Discover.",
		{id},
		async ({id}) => {
			if (!(await can("creations.write"))) return text(notAllowed("make themes and cosmetics"));
			const c = await newer("OPEN_CREATION", {id});
			return text(`Showing "${c.name}" in Grumble.`);
		},
		false,
	);

	tool("grumble_open", "Shows a channel or DM in Grumble's window.", {channel_id: id}, async ({channel_id}) => {
		await grumble.ask("SELECT_TEXT_CHANNEL", {channel_id});
		return text("Opened in Grumble.");
	}, false);

	tool(
		"grumble_watch",
		"Starts (or with stop, stops) keeping new messages in a channel or DM, for grumble_new_messages.",
		{channel_id: id, stop: z.boolean().optional()},
		async ({channel_id, stop}) => {
			await grumble.watch(channel_id, !stop);
			return text(stop ? "Stopped watching." : "Watching: new messages are kept for grumble_new_messages.");
		},
	);

	tool("grumble_new_messages", "New messages in the channels being watched since this was last asked (and forgets them).", {}, async () => {
		await grumble.conn();
		const got = grumble.messages.splice(0);
		return text(got.length ? got.map((m) => `(${m.channel_id}) ${line(m.message)}`).join("\n") : `Nothing new${grumble.watched.size ? "" : " (nothing's being watched: use grumble_watch)"}.`);
	});

	tool("grumble_notifications", "Grumble's notifications since this was last asked (and forgets them).", {}, async () => {
		await grumble.conn();
		if (!grumble.may("rpc.notifications.read")) return text("You didn't let this tool see notifications.");
		const got = grumble.notifications.splice(0);
		return text(got.length ? got.map((n) => `[${when(n.at)}] ${n.title}: ${n.body}`).join("\n") : "No notifications.");
	});

	tool("grumble_voice", "Which voice channel you're in, if any, who's there, and whether you're muted or deafened.", {}, async () => {
		const [where, settings] = await Promise.all([grumble.ask("GET_SELECTED_VOICE_CHANNEL"), (await can("rpc.voice.read")) ? grumble.ask("GET_VOICE_SETTINGS") : null]);
		const people = (where?.voice_states ?? []).map((v) => v.nick ?? nameOf(v.user)).join(", ");
		const you = settings ? ` You're ${settings.mute ? "muted" : "not muted"}${settings.deaf ? " and deafened" : ""}.` : "";
		return text(where ? `In ${where.name} (${where.id})${people ? ` with ${people}` : ""}.${you}` : `Not in a voice channel.${you}`);
	});

	tool("grumble_join_voice", "Joins a voice channel (you, in Grumble).", {channel_id: id}, async ({channel_id}) => {
		await grumble.ask("SELECT_VOICE_CHANNEL", {channel_id, force: true});
		return text("Joined.");
	}, false);

	tool("grumble_leave_voice", "Leaves the voice channel you're in.", {}, async () => {
		await grumble.ask("SELECT_VOICE_CHANNEL", {channel_id: null});
		return text("Left voice.");
	}, false);

	tool(
		"grumble_set_voice",
		"Mutes or unmutes you, and deafens or undeafens you.",
		{mute: z.boolean().optional(), deaf: z.boolean().optional()},
		async ({mute, deaf}) => {
			const s = await grumble.ask("SET_VOICE_SETTINGS", {...(mute === undefined ? {} : {mute}), ...(deaf === undefined ? {} : {deaf})});
			return text(`You're ${s?.mute ? "muted" : "not muted"}${s?.deaf ? " and deafened" : ""}.`);
		},
		false,
	);
}
