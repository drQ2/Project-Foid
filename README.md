# Foid-Chan

A locally-hosted, single-server Discord bot powered by the Google Gemini API (with an optional
**DeepSeek** text mode). At its core she's a **character** whose personality shifts with how much
she likes each user (an **affection** system), but she's grown a lot of limbs:

- **Chat** — in-character replies that self-modulate by affection, with rolling memory and durable per-user notes.
- **Pluggable text brain** — optionally route *all text* generation to **DeepSeek (V4)** while Gemini keeps everything non-text (vision, voice, image generation). Switches per message, automatically.
- **Vision & images** — *sees* images / GIFs / stickers / custom emojis / avatars, and *generates & edits* images.
- **File reading** — *reads* file attachments people share: PDFs (Gemini's native document understanding), text/markdown/code/CSV/JSON/logs, and audio files (transcribed). Files on the current message are auto-read; she digs up files from earlier messages herself via a `read_attachment` tool.
- **Web search** — looks things up live online (news, facts, prices, current events) via a `web_search` tool, with source links.
- **Rich embeds** — can post custom formatted embed cards (title, description, color, fields, images, footer) via a `send_embed` tool.
- **Server-native** — uses your server's custom emojis & stickers, reacts, and saves/re-posts memes & GIFs.
- **Voice** — joins voice channels for real-time spoken conversation (Gemini Live API) **and** plays music from YouTube (`!play`).
- **Moods & marriage** — a global mood she switches herself (coloring her personality + Discord status), an interactions leaderboard, and marriage at max affection.
- **Agentic moderation** *(opt-in, admin-only)* — admins can tell her in plain English to run multi-step server-admin tasks (ban/kick/timeout, manage channels/roles/permissions, assign roles server-wide, post messages, DM people, **schedule messages for later**) — she plans and executes them via tools, asking to confirm destructive/bulk steps.
- **Skills — she codes her own features** *(admin-only)* — describe a behavior ("greet everyone who joins in #general") and she writes the JavaScript plugin herself, debugs it until it loads, and runs it permanently once you approve it with a button. Persists across restarts as a plain editable file.

This bot is **local-only and private**: it runs on one machine, talks only to Discord, Google
(Gemini), and (for `!play`) YouTube, and keeps its secrets in `config.json` on disk. Nothing about
your server is uploaded anywhere.

Everything is **config-driven** (`config.json`) and **content-driven** (persona files, `moods.json`,
`SYSTEM_INSTRUCTIONS.txt`) — there are no magic numbers in code, so you can retune and re-skin it
without touching JavaScript.

---

## Prerequisites

- **Node.js 20 or newer** (developed/tested on Node 24). Check with `node --version`.
- A **Discord application + bot**.
- A **Google Gemini API key**.
- **Optional:** a **DeepSeek API key** (only if you want to enable DeepSeek text mode).
- **Optional, only for `!play` (music):** **ffmpeg** on your PATH and the **yt-dlp** binary
  (a copy is bundled at `bin/yt-dlp.exe` for Windows). Voice *conversation* needs neither.

---

## 1. Install

```bash
npm install
```

This pulls the runtime deps: `discord.js`, `@google/genai`, `better-sqlite3` (database), and the
voice stack (`@discordjs/voice`, `prism-media`, `libsodium-wrappers`, `opusscript`). On Windows/Node
24 these all install as prebuilt binaries / WASM — no compiler needed. (The bot also self-heals: if
a core dependency is missing at boot it runs `npm install` for you.)

> **Music note:** `!play` shells out to **ffmpeg** + **yt-dlp** (not npm packages). ffmpeg must be on
> your PATH (or set `voice.music.ffmpegPath`); yt-dlp ships at `bin/yt-dlp.exe`
> (`voice.music.ytdlpPath`). Voice conversation works without either.

## 2. Create the Discord bot

1. Go to the [Discord Developer Portal](https://discord.com/developers/applications) → **New
   Application**.
2. **Bot** tab → **Add Bot** → copy the **token** (this is `discord.token`).
3. **General Information** tab → copy the **Application ID** (this is `discord.clientId`).
4. **Bot** tab → enable these **Privileged Gateway Intents**:
   - **Server Members Intent**
   - **Message Content Intent**
   (Presence is not needed.)
5. **OAuth2 → URL Generator**: scope `bot`, permissions at least *Send Messages, Read Message
   History, Use External Emojis, Attach Files, Add Reactions*. Open the generated URL and invite
   the bot to **your one server**.
   - **For the optional moderation module**, also grant the powers you want it to wield: *Manage
     Server* (rename server / set icon), *Ban Members, Kick Members, Moderate Members (timeouts),
     Manage Channels, Manage Roles, Manage Messages, Manage Expressions* (custom emojis), and *Move
     Members / Mute Members / Deafen Members* (voice control) — and drag the bot's role **above** the
     members/roles it should manage (Discord's hierarchy means it can never act on anyone ranked at or
     above itself). No extra gateway intents are needed beyond the two privileged ones above.
6. Get your **server (guild) ID**: enable Developer Mode in Discord (User Settings → Advanced),
   then right-click the server icon → **Copy Server ID** (this is `discord.guildId`).

The bot also needs `Guilds`, `Guild Messages`, `Guild Members`, `Guild Expressions` (emojis/
stickers) and `Guild Message Reactions` intents — the first two privileged ones above cover the
gated parts; the rest are enabled in code.

## 3. Get a Gemini API key

1. Open [Google AI Studio](https://aistudio.google.com/apikey).
2. Create an API key and copy it (this is `gemini.apiKey`).

> **Optional — DeepSeek text mode:** if you'd rather run all *text* through DeepSeek (cheaper, and
> very capable), create a key at [platform.deepseek.com](https://platform.deepseek.com/) and put it
> in `deepseek.apiKey`, then set `deepseek.enabled: true`. Gemini still handles everything non-text
> (vision, voice, image generation). See **DeepSeek mode** under *How she works*. You still need a
> Gemini key — DeepSeek mode does not replace it.

## 4. Configure

Copy the template and fill it in:

```bash
cp config.example.json config.json
```

At minimum, replace the placeholder values:

| Key                 | What it is                                  |
|---------------------|---------------------------------------------|
| `discord.token`     | Bot token from the Developer Portal         |
| `discord.clientId`  | Application ID                              |
| `discord.guildId`   | Your single server's ID                     |
| `gemini.apiKey`     | Gemini API key from AI Studio               |
| `deepseek.apiKey`   | *(Optional)* DeepSeek key — only if `deepseek.enabled` is `true` |

Everything else has sensible defaults you can tune (see **Configuration reference** below). If a
required key is missing or still a placeholder, the bot prints a friendly error naming the exact
key and exits.

## 5. Run

```bash
node index.js     # or: npm start
```

On first run it creates `data/bot.db` and logs `Logged in as <bot> ...`. Mention the bot or
reply to it in your server and she'll respond.

---

## How she works

### Text brain: DeepSeek talks, Gemini only sees
By default Gemini handles everything. Turn on **DeepSeek mode** (`deepseek.enabled: true` +
`deepseek.apiKey`) and **DeepSeek (V4) writes every reply** — chat, the tool-calling loop, and the
small flavor-text generations (profile blurbs, marriage/divorce reactions). **Gemini never
takes a conversational turn.** Its only jobs become:

- **Vision (eyes only, on demand):** DeepSeek can't see, so Gemini is its eyes — but *looking is a
  tool DeepSeek chooses to use*. Shared visuals are held back with a context note ("N visual(s)
  attached — call view_images"), and only when DeepSeek calls **`view_images`** does Gemini
  *describe* them to text. No more auto-describing every emoji/sticker/image every turn; Gemini
  never speaks to the user.
- **Reading (files):** same pattern for file attachments — Gemini *extracts* a shared PDF or
  *transcribes* an audio file to text (`src/gemini/reader.js`), and DeepSeek discusses it. Text/code
  files skip Gemini entirely (they're inlined as plain text).
- **Image generation / editing:** the image model, called directly (separate from the chat router).

So a shared image no longer hands the whole turn to Gemini — the pipeline holds the raw bytes as
pending visuals, DeepSeek sees only a note that they exist, and a `view_images` call captions them
(`src/gemini/vision.js`) exactly **once** per message (the result is cached for the rest of the tool
loop). Images a tool fetches explicitly (`fetch_pfp`) are still captioned automatically. DeepSeek's
API is OpenAI-compatible; a thin adapter (`src/deepseek/`) translates the bot's Gemini-shaped contents,
tool declarations, and responses both ways.

> **Still on Gemini, unavoidably:** real-time **voice** conversation uses the Gemini **Live API**
> (audio in/out — DeepSeek has no voice model), and **`web_search`** uses Gemini's Google Search
> grounding to *retrieve* facts that are then handed to DeepSeek (like vision — Gemini provides, DeepSeek
> speaks). Disable `voice` / `webSearch` if you want zero Gemini text of any kind.

- **Model:** `deepseek.models.chat` — `deepseek-v4-flash` (cheaper/faster) or `deepseek-v4-pro` (stronger). Both support tool calls.
- **Thinking:** off by default for chat (fastest/cheapest); set `deepseek.thinking: true` for reasoning mode. Moderation turns enable it automatically (`moderation.thinking`).
- **No fallback:** DeepSeek mode is strict — text uses DeepSeek, and if it errors you get the normal error reply (Gemini is not silently used as a backup for text).
- **Heads-up:** DeepSeek runs its own (non-configurable) content moderation, so the Gemini `safetySettings` do **not** apply to DeepSeek text — a strongly NSFW persona may see refusals it wouldn't on Gemini.

### Web search
With `webSearch.enabled` on, the bot gets a `web_search` tool it calls on its own whenever a question
needs current or real-world info. The search itself runs through **Gemini's Google Search grounding**
using your existing Gemini key — so it works on **both** Gemini and DeepSeek turns (DeepSeek's API
can't browse on its own; the tool bridges that gap). The bot gets back a grounded answer plus source
links and weaves it into its reply. Tune with `webSearch.maxResults`; turn it off with
`webSearch.enabled: false`.

### Affection, persona & tiers
Every user has an **affection** score (default range 0–100, starting at 50). There is a single
**persona** — the character — in `personalities/808.txt`, always applied. It includes the
character's description, appearance, hobbies, voice, **and its own guidance for how to treat
people at each affection level**. Each turn the bot is told the current user's affection and
tier, so the one character self-modulates (curt when it dislikes you, adoring when it loves you).

The bot's **display name follows the persona file's name**: `personalities/808.txt` → it sets
its guild nickname to `808`. Renaming the persona file (and pointing `files.basePersona` at it)
renames the bot — handy when swapping personas. (Requires the "Change Nickname" permission.)

Affection still maps to a named **tier**, used for the persona's per-level guidance, the
`!profile` display, the feedback footer, and the bias multipliers:

| Affection | Tier    | gain× | loss× |
|-----------|---------|-------|-------|
| 0–20      | hostile | 0.7   | 1.3   |
| 21–40     | cold    | 0.85  | 1.15  |
| 41–60     | neutral | 1.0   | 1.0   |
| 61–80     | warm    | 1.15  | 0.85  |
| 81–100    | adoring | 1.3   | 0.7   |

Tier boundaries, names, and multipliers live entirely in `config.affection.tiers`, so you can
re-band them without code changes. To make a **new** character, copy `persona.template.txt` (a
ready-to-fill framework) into `personalities/`, name the file your character's display name, fill
it in, and switch with `!swap_persona <name>`. A clean example persona ships as
`personalities/Juno.txt`. The persona is your character's *soul*; the mechanics (tools, emoji
rules, affection bias) live in `SYSTEM_INSTRUCTIONS.txt`.

- **First impressions**: a brand-new user has no fixed score. For their first few messages
  (`affection.firstImpression.messageWindow`), the bot forms a first impression and sets a
  starting baseline. After that it only makes small incremental adjustments.
- **Feedback footer**: when her feelings change in a turn, she appends a Discord subtext line
  like `-# [AFFECTION: -3]`. This is rendered by code (reliable), and any footer the model
  writes itself is stripped to avoid duplicates. Toggle with `affection.showFeedback`.
- **Affection bias**: her judgment isn't neutral — it's skewed by how she already feels. The
  higher a user's current tier, the more charitably she reads ambiguous messages and the more
  forgiving she is; lower tiers are harsher. Mechanically, each tier has a `gainMultiplier` and
  `lossMultiplier` (in `affection.tiers[n]`) applied to the raw delta before rounding/clamping —
  e.g. *adoring* scales gains ×1.3 and losses ×0.7, while *hostile* does gains ×0.7, losses ×1.3.
  Tune them in config. The personality files and `SYSTEM_INSTRUCTIONS.txt` reinforce the same
  bias at the model's interpretation level.

`SYSTEM_INSTRUCTIONS.txt` is separate: it's the *operating manual* (tools, output rules, how to
use emojis) — the mechanics, not the feelings. It's always injected first.

### Memory
- **Global rolling memory**: she stores only the exchanges she actually **replied to** — mixed
  across all users and channels, up to `memory.rollingWindow` exchanges — and feeds that recent
  slice back as context each turn. It is *not* split per user or per channel; she remembers
  several people at once. User messages are stored with the speaker's name so the mixed history
  stays attributable.
- **On-demand history**: for messages she did *not* reply to, she can call the `get_chat_history`
  tool to pull the last `memory.historyToolMaxFetch` messages from the current channel live.

### Vision
When a triggering (or replied-to) message has images, GIFs (including Tenor/embed GIFs), Discord
stickers, custom emojis, or when profile-picture viewing is on, those are fetched so she can
actually *see* them. On the pure-Gemini path they're attached to the turn directly; in DeepSeek
mode they become *pending* visuals she views on demand via `view_images`. Caps and toggles are
under `vision`.

**Follow-up continuity:** images persist for a few turns. If a later message brings no new media
of its own (e.g. "why does he look like that?"), recently-shared images from the channel are still
available (attached on the Gemini path, viewable via `view_images` in DeepSeek mode) — the real
bytes, not a remembered description, so there's no drift. Bounded by `vision.recentMedia`
(`maxItems`, `ttlSeconds`).

### File reading
She *reads* file attachments, in several formats (`documents` config, `src/services/documents.js`):

- **PDF** — attached natively; Gemini's document understanding reads the real thing (layout, tables,
  scanned pages).
- **Text-likes** — `.txt`/`.md`, code in ~50 languages, `.csv`/`.json`/`.yaml`, logs, subtitles… —
  inlined as plain text (per-file `maxTextChars` cap, binary-sniffed so a mislabeled `.exe` can't
  sneak in).
- **Audio files** (`.mp3`/`.wav`/`.ogg`, incl. Discord voice messages sent as files) — Gemini
  listens and transcribes/describes.

Files on the **current** (or replied-to) message are read automatically — up to
`documents.maxPerMessage`, each capped at `documents.maxBytes`. For files from **earlier**
messages she's agentic about it: `get_chat_history` rows list every attachment (filename + type +
messageId), and the **`read_attachment`** tool fetches one on demand — by messageId, by fuzzy
filename search over the last `historySearchLimit` messages, or "the latest file here" with no
arguments. In DeepSeek mode Gemini extracts PDFs/audio to text first (same eyes/ears pattern as
vision), so DeepSeek still writes every reply. Unsupported formats (docx, zip, exe…) get an honest
"can't read that" note instead of a hallucination.

### Media memory
She can `save_media` (gifs/memes worth keeping — downloaded to `data/media/` or stored as a
URL) and `search_saved_media` to re-post them later. The store is bounded by
`media.maxSavedItems` (least-used/oldest is evicted when full).

### Image generation
She can `generate_image` from a prompt using the configured image model, rate-limited by
`imageGeneration.maxPerMinute`. It also **edits** images: a shared image, or someone's pfp
(`fetch_pfp` grabs another user's avatar by mention/name, e.g. "edit John's pfp").

### Reactions
She can add emoji reactions to messages (`react_to_message`) — normal unicode or this server's
custom emojis. Toggle with `behavior.reactions`.

### Memory artifacts (per-user notes)
On her own initiative she saves durable notes ("artifacts") about a user via the
`remember_about_user` tool — names, interests, jobs, meaningful moments, inside jokes. These are
injected into her context each turn (under "What you remember about this user") so she actually
uses them and avoids re-saving duplicates; storage is bounded by `artifacts.maxPerUser` (oldest
evicted when full). Users can view what she's saved about them via a **"What I remember"** button
on the `!profile` embed, which replies with an **ephemeral** (only-you-can-see-it) list. Toggle
with `artifacts.enabled` / `artifacts.profileButton`.

### Agentic moderation (opt-in, admin-only)
When `moderation.enabled` is on, **bot admins** can talk to her in plain language to run real
server-admin work, and she'll plan it into tool calls and execute it — chaining many steps in a
single request. For example:

> "ban John, then create a channel named #rules and post some basic rules in it. Create a @members
> role and assign it to everyone except bots. DM me when you're done."

She can do essentially **anything her Discord permissions allow**:
- **Server:** rename the server, set its icon.
- **Members:** ban / unban / kick / timeout / remove-timeout, set nickname, **bulk-rename everyone** (e.g. number them `1…N`), and move / server-mute / server-deafen / disconnect members in voice.
- **Channels:** create / edit / delete, move & reorder, set topic/slowmode/nsfw/bitrate/user-limit, channel permission overwrites, create threads, pin / unpin messages, post messages (text and/or rich embeds), bulk-purge.
- **Roles:** create / edit / delete, edit role permissions, reorder in the hierarchy, assign / remove (single or **server-wide**).
- **Other:** create invites, add / delete custom emojis, DM users (text, rich embeds, and/or attached images/gifs — `send_dm` carries embeds & media even though `send_embed` can't reach DMs), and **schedule** any message (channel or DM) to fire later via `schedule_message` / `list_scheduled_messages` / `cancel_scheduled_message`.
- **Read tools** — `list_members` (paginated, with each member's roles), `list_roles`, `list_channels` to resolve names like "John" to ids.

Because DeepSeek is cheap, even a big multi-step task costs a trivial amount.

Safety is built in:
- **Admin-gated.** The tools are only shown to — and only executed for — users in `discord.adminIds`.
  Set `moderation.allowDiscordAdmins: true` to also allow anyone with Discord's **Administrator**
  permission. Non-admins never see these tools, and the dispatcher hard-refuses them as a backstop.
- **Protected targets.** With `protectGuildAdmins` (default on), she refuses to ban/kick/timeout/
  rename or strip roles from the **server owner**, **bot admins**, **herself**, or anyone with the
  **Administrator** permission. Discord's role hierarchy applies on top (she can't act above her own
  role).
- **Confirmation for the dangerous stuff.** Destructive actions (deleting a channel/role) and
  server-wide/bulk ones (role changes across everyone, large purges, mass bans past
  `bulkThreshold`) are **queued**, not run inline — she posts a plan with **Confirm/Cancel** buttons
  and only the requesting admin can approve, within `confirmTimeoutSeconds`. Routine single actions
  run immediately so dependent steps (create a channel → post into it) can chain on real ids.
- **Audited.** Every executed action is appended to `moderation.logFile` (`data/moderation.log`) and
  the normal log.
- **Reasoning on by default.** Under DeepSeek mode these agentic turns run with thinking enabled
  (`moderation.thinking`, default `true`) for better multi-step planning; the reasoning is replayed
  across the tool loop so DeepSeek's thinking-mode contract is satisfied.

She still replies in character — she just *does the work* instead of refusing over mood/affection.
The bot must hold the matching Discord permissions (see step 2). Turn the whole module off with
`moderation.enabled: false`.

### Skills: she writes her own features (admin-only)
Everything above is a feature *someone coded for her*. **Skills** let her code her own: a bot admin
describes a behavior in plain language, and she writes a JavaScript plugin, saves it, and — once you
approve it — runs it forever. Ask her:

> "greet everyone who joins in #general, and wave goodbye when someone leaves"

She writes the module, you get a **Confirm/Cancel** prompt, you press Confirm, and from that moment
every join and leave fires her code — including after restarts. No redeploy, no touching the repo.

**A skill is one file** in `skills/`, an ES module with this shape:

```js
export default {
  description: 'greets joiners, waves off leavers in #general',
  events: {
    guildMemberAdd: async (ctx, member) => {
      const ch = member.guild.channels.cache.find((c) => c.name === 'general');
      await ch?.send(`welcome ${member}! 👋`);
    },
    guildMemberRemove: async (ctx, member) => {
      const ch = member.guild.channels.cache.find((c) => c.name === 'general');
      await ch?.send(`${member.user.username} left. bye 👋`);
    },
  },
  command: async (ctx, message, args) => message.reply('or add a !command'),
};
```

- **`events`** — any of `guildMemberAdd`, `guildMemberRemove`, `messageCreate`,
  `messageReactionAdd`, `voiceStateUpdate`, `interactionCreate`. Handlers get
  `(ctx, ...discord.js event args)`.
- **`command`** — optional; runs when someone types `!<skillname>`.

**What `ctx` gives a skill:**

| | |
|---|---|
| `ctx.client` / `ctx.config` / `ctx.logger` | the real discord.js `Client` and friends |
| `ctx.services` | her live services — `affection`, `memory`, `media`, `moods`, `block`, `artifacts`, `leaderboard` |
| `ctx.store` | **persistent per-skill storage** — `get(k, fallback)`, `set(k, v)`, `update(k, fn, fallback)`, `delete(k)`, `all()`, `clear()` |
| `ctx.ai` | **the bot's own models, no API key** — `chat(prompt, opts)`, `image(prompt)`, `describe(urlOrPart)`, `search(query)` |
| `ctx.skills` | `list()` and `has(name)` — introspection without scraping the folder |

**Skills never get an API key.** `ctx.ai` routes through the same provider layer the chat pipeline
uses (DeepSeek for text when enabled, Gemini for images/vision/search), so the key stays in the bot
process — a skill can't log, post, or leak what it never holds, and it inherits retries, safety
settings and rate limits instead of hand-rolling `fetch()`:

```js
const reply = await ctx.ai.chat('roast this username in one line: ' + member.user.username);
const seen  = ctx.store.update('joins', (n = 0) => n + 1);   // survives restarts
```

**Buttons, select menus and modals** work too: send components normally and prefix every `customId`
with `skill:<yourname>:`. Interactions with that prefix are routed back to that skill's
`interactionCreate` handler — and only that one, so skills can't hijack each other's components or
the bot's own buttons.

**Her tools:** `create_skill` (write or overwrite), `list_skills`, `read_skill` (fetch the source
before editing), `remove_skill` (delete — its events and command stop immediately).

**She debugs her own code.** `create_skill` imports the file straight away, so a syntax error or a
broken contract comes back to her as the tool result — she fixes it and re-saves under the same name,
without you seeing the failed attempt. Only code that actually loads is ever offered to you.

Safety — skills run **in-process with full bot privileges**, so this is the same trust level as
moderation and is gated accordingly:
- **Admin-only.** `create_skill` / `read_skill` / `remove_skill` are only shown to, and only executed
  for, users in `discord.adminIds`, and only in the server (never in DMs). The dispatcher re-checks
  on execution, so a hallucinated call from a non-admin turn is refused.
- **Nothing runs until you approve it.** New code is saved as an inert draft in `skills/.drafts/`
  and validated there; it becomes a live skill only after you press **Confirm** (the same prompt
  moderation uses, same `moderation.confirmTimeoutSeconds`). Cancel, ignore it, or restart, and the
  draft is deleted. This matters because her context legitimately contains *other people's*
  remembered messages — an admin being the one talking isn't proof the admin asked for that code, so
  the button is the real authorization.
- **A broken skill can't take her down.** Every handler runs inside its own try/catch; one skill
  throwing is logged and the others still run. A skill that fails to load at boot is skipped with a
  warning (and `list_skills` reports it under `brokenDrafts`) rather than blocking startup. The
  catch only wraps what the handler `await`s, though — work a skill defers with `setTimeout` or an
  un-awaited promise escapes it and lands in the process-level handler in `index.js` (logged, not
  fatal). Nothing stops a skill from blocking the event loop with an infinite loop, either; you're
  trusting the code, which is why a human approves it.
- **Scoped like the chat pipeline.** Skill events only fire for your configured guild — never DMs,
  never her own messages (no greet-loops), never blocked users.
- **Built-ins win.** A skill can't take the name of a real command (`help`, `profile`, `lb`, …);
  those are refused at creation instead of silently producing a dead `!command`.

The folder **is** the store: `skills/<name>.js` are plain readable files you can edit or delete by
hand, and they're reloaded on every boot. Edited one live? **`!reload <skill>`** (admin) re-imports it
without a restart — no confirmation prompt, because that file is already approved code and anyone
who can edit it already has filesystem access; it can't promote an unconfirmed draft. Per-skill state
lives beside them in `skills/.data/<name>.json`, and is deliberately **kept** when a skill is removed
(delete the JSON to wipe it). Names are lowercased (`1–32` chars, letters/digits/`_`/`-`). Turn the
system off with `skills.enabled: false`.

### Voice modes & music
Two independent voice features share the same connection-per-guild:
- **Live conversation** (`voice.mode: "live"`, default) — the Gemini **Live API**: one realtime
  WebSocket carries audio in and out. The bot mixes all speakers into one 16 kHz mono stream (no
  per-speaker diarization, so identity is injected as `(Name is now speaking)` text), and streams
  24 kHz replies back. **Turn-taking is bot-controlled** (`voice.vadMode: "manual"`, default): she
  declares user turns from Discord's ground-truth speaking events instead of letting Gemini's
  server VAD interrupt her on every stray sound — someone must keep talking over her for
  `voice.bargeInMinMs` (600ms) before she stops to listen, and a turn ends after
  `voice.turnSilenceMs` (1200ms) of room silence (`voice.bargeIn: false` = she always finishes;
  `vadMode: "auto"` = the old server-VAD behavior). Long calls stay alive via sliding-window
  context compression. A `pipeline` fallback mode does the slower STT → chat model → TTS instead.
  While in a call it can hang up via the `leave_vc` tool.
- **Music** (`!play`) — a separate `MusicService` pipes **yt-dlp → ffmpeg → Discord** to play any
  yt-dlp-supported link (YouTube etc.); a bare query becomes a YouTube search. It runs independently
  of the AI voice (starting music ends a live call so audio doesn't overlap). Configured under
  `voice.music`. See [`src/voice/README.md`](src/voice/README.md) for internals.

### General commands
- `!profile [@user]` — a relationship card: an **affection bar** (10-segment) with the /10 rating +
  tier, **interactions**, marriage status (💍 ∞ when married), a short in-character AI blurb, and a
  **🗂 What I remember** button. Profiling the bot shows a neutral system stats card (with her
  current mood); unregistered users can't be profiled. The embed layout is isolated in
  `buildProfileEmbed()` in [`src/handlers/commands/profile.js`](src/handlers/commands/profile.js)
  (look for the `<-- CUSTOM EMBED GOES HERE` marker) so you can drop in your own design.
- `!leaderboard` / `!lb` — ranks users by interaction count (affection shown as /10); the top
  `leaderboard.topN` get medals. The top `leaderboard.standingTopN` also get a "SERVER STANDING"
  line injected into the bot's context so she knows her regulars.
- `!marry` / `!divorce` — marry the bot (requires **max affection** AND at least
  `marriage.minInteractions` interactions). Marriage freezes affection at max (∞ on the profile)
  and reframes you as her spouse in context. Divorce resets affection to 0 and force-locks her
  mood to `marriage.divorce.moodOnDivorce` (default: angry) for a while. Admins can force either
  with `!marry @user` / `!divorce @user`.
- `!help` — a grouped list of every command available to the caller (admin section shown only to admins).

### NSFW: Rule34 search
- `!r34 <tags>` (alias `!rule34`) — searches **rule34.xxx**. Tags are space-separated, `-tag`
  excludes, and a bare number sets how many results (order-independent, like every other command):
  `!r34 cat_girl` · `!r34 cat_girl -ai_generated` · `!r34 3 cat_girl`. Images post as embeds
  (title = post id, linked to the post page, with score/rating and a tag list); videos post as
  links, since Discord can't render video inside an embed.

**Off by default** (`rule34.enabled: false`) and gated on several axes — see the
`_rule34_comment` in [`config.example.json`](config.example.json) for every key:

- **Where it runs:** `requireNsfwChannel` (default **on**) limits it to age-restricted channels —
  threads inherit their parent's flag; `allowInDms`, `allowedChannels`, and `adminOnly` narrow it
  further.
- **Filters:** `ratings` whitelist, `minScore`, `allowVideo`, and `extraTags` (appended to *every*
  query, e.g. `["-ai_generated"]`). `sort` (`random`/`score`/`id`/newest) and `searchLimit` control
  what pool gets filtered; `resultsPerSearch`/`maxResultsPerSearch` cap output.
- **Blacklist:** `blacklistTags` is applied **twice** — as negative tags in the query, *and* again
  against each returned post's own tag list. The second pass is authoritative, because posts are
  routinely mis-tagged and the query-side list is capped (`maxQueryBlacklist`) by what the API
  accepts. Entries ending in `*` are prefix wildcards (`young_*`), which only the post-filter can
  apply. Asking for a blacklisted tag outright is refused. The shipped default blocks the
  underage/illegal categories; **it's a JSON array, so defining your own `rule34` block replaces
  that list wholesale** — copy over what you want to keep. Boot warns if it ends up empty.
- **Output & limits:** `embed`, `embedColor`, `showTags`/`maxTagsShown`, `spoiler`,
  `deleteCommandMessage`, plus `cooldownSeconds` (per user) and `maxPerMinute` (global).

> ⚠️ **Credentials are required.** As of 2025 rule34.xxx rejects anonymous API requests
> (`"Missing authentication"`), so set `rule34.apiKey` + `rule34.userId` from your rule34.xxx
> account (**Account → Options → API Access Credentials**). They must be set together — boot fails
> on one without the other, and warns when the command is enabled with neither.

### Voice & music
- `!join [@user]` — the bot joins the voice channel you (or a mentioned user) are in and starts a
  **live spoken conversation** (Gemini Live API): it hears everyone through one mixed mic and replies
  out loud in persona. It can also join on its own via the `join_vc` tool ("hop in the call").
- `!play <youtube link | search terms>` — streams audio into your voice channel (yt-dlp → ffmpeg).
  A bare query is treated as a YouTube search. If the bot was in a live call, that ends so music has
  the channel. Playing a new track replaces the current one.
- `!leave` — leaves voice, stopping music **and/or** a live call. The bot can also leave on its own
  via the `leave_vc` tool (asked to hang up in-call).

**Admin commands** (restricted to user IDs in `config.discord.adminIds`):
- `!forget` — wipes the **active persona's** conversation memory (and the recent-media buffer).
  Leaves affection, user notes, and saved media intact.
- `!swap_persona [name]` — swaps the active persona in real time (no restart). With no name it
  lists available persona files. Swapping runs `!forget` first, renames the bot to the persona's
  file name, and persists the choice to `config.json`. e.g. `!swap_persona Foid-Chan`.
- `!set_affection @user <num>` — sets a user's affection to an absolute value (clamped to range).
  Accepts a mention or a raw user ID. Refuses the bot/other bots and validates the user exists.
- `!block @user [reason]` / `!unblock @user` — manually block/unblock a user (mention or ID).
  Refuses blocking the bot or an admin.

**Blocking:** blocked users are ignored entirely — no chat, commands, or interactions. If they try
to interact deliberately they get a private "You're blocked." notice (a DM for messages, an
ephemeral reply for slash/buttons), throttled by `behavior.blockNoticeCooldownSec`. The bot can
also block/unblock on its own via the `block_user` / `unblock_user` tools — blocking only for
genuinely abusive behavior, and unblocking if it chooses to forgive (e.g. a relayed apology).

**Slash commands** (registered to the guild on startup; also restricted to `adminIds`):
- `/type <msg> [reply_to]` — makes the bot say `msg` in the current channel, optionally as a reply
  to the message id in `reply_to`. You get a private "Sent ✓" confirmation; everyone else just sees
  the bot speak.

The prefix-command prefix is `config.discord.prefix` (default `!`). Slash commands require the bot
to have been invited with the **`applications.commands`** scope — if `/type` doesn't appear, re-invite
it with that scope (OAuth2 → URL Generator → scopes `bot` + `applications.commands`).

---

## Architecture: how a message becomes a reply

A normal chat message flows through `src/handlers/messageCreate.js`:

1. **Gates** — ignore self/bots, wrong guild, blocked users; then `routeCommand()` checks for a
   `!`-prefix command (those are handled entirely separately, *not* by the AI). If it's not a command
   and `shouldRespond()` passes (mention / reply / keyword / random chance), continue.
2. **Build context** — `src/gemini/contextBuilder.js` `buildSystemInstruction()` assembles the system
   prompt in a fixed order: `SYSTEM_INSTRUCTIONS.txt` → persona → current mood →
   affection-tier framing *or* `[MARRIED]` → server-standing → per-user notes →
   emoji/sticker list. Rolling memory + the current (multimodal) message become the `contents`.
3. **The tool loop** — it calls `generate()` (`src/gemini/generate.js`). That function is a **provider
   router**: with DeepSeek mode on, DeepSeek writes every reply; shared visuals are held back as
   pending images that DeepSeek views on demand via the `view_images` tool (Gemini describes them
   to text, `src/gemini/vision.js`, and takes no conversational turn). Only non-image media (voice
   audio) falls back to Gemini. With DeepSeek off, everything goes to Gemini. Either way it returns
   the same shape, then:
   - If the model returned **text and no tool calls**, that's the reply — done.
   - If it returned **function calls**, each is run through `ToolDispatcher.dispatch()`
     (`src/handlers/toolDispatcher.js`) — a `switch` on the tool name that calls the matching service
     (`services.affection`, `services.media`, `services.moods`, …) or does Discord work
     (reacting, stickers). Each result is fed back to the model as a `functionResponse`, and the loop
     repeats (up to 5 iterations) so it can use the results or finish with text.
4. **Assemble & send** — strip any self-written affection footer / leaked `→ tool` annotations, render
   the authoritative footer, then send the text reply first and any **media** (generated images, saved
   gifs, stickers) as a **separate** follow-up message so embeds render cleanly.

Two important distinctions:
- **`!`-commands are not tools.** They're plain handlers in `src/handlers/commands/`. The model's
  *tools* (`adjust_affection`, `switch_mood`, `generate_image`, `react_to_message`, `save_media`,
  `fetch_pfp`, `read_attachment`, `remember_about_user`, `block_user`, `join_vc`, …) are what it
  invokes **on its own initiative** mid-conversation. Which tools exist is gated by config in
  `src/gemini/tools.js`.
- **Voice tools are separate.** The Live voice session declares only `leave_vc` and handles the Live
  API's `toolCall` via `sendToolResponse` — a different path from the text pipeline above.

Component interactions (buttons, slash commands) go through `src/handlers/interactionCreate.js`,
which routes by `customId` prefix (currently the profile's `artifacts:` button) and dispatches
slash commands.

---

## Moods, marriage & leaderboard

### Moods
There's one **global mood** at a time, defined in **`moods.json`** (the mood with `"default": true`
— neutral — is the fallback). The bot **chooses its own mood** via the `switch_mood` tool when its
feelings shift; the active mood's `prompt` is injected into her context so it colors everything she
says. A **divorce** forces and locks the `marriage.divorce.moodOnDivorce` mood (default: angry) for
`forcedMoodDurationMinutes`; her own `switch_mood` calls are ignored while locked, and when the lock
expires the mood resets to the default.

The current mood is also **streamed to the bot's Discord status** — it shows as a `Playing <mood>`
activity using the mood's `emoji` + `name` (e.g. `Playing 😊 Cheerful`), re-synced every ~30s, so
self-switches, forced-mood expiry, and divorces all show on the bot's profile. Toggle the whole
system with `moods.enabled`; point `moods.file` at a different definitions file to re-skin it.

### Marriage
`!marry` marries a user to the bot when **both** gates pass: their affection is at `affection.max`
**and** they have at least `marriage.minInteractions` interactions with her. Multiple users can be
married to her at once (intended). Marriage **freezes affection at max** (enforced in
`AffectionService.adjust()` — chat/tool adjustments no-op), shows 💍 **∞ / 10** on `!profile`, and
swaps the affection-tier framing in context for a `[MARRIED]` block (unconditional adoration).
`!divorce` drops the marriage, resets affection to `affection.min`, and force-locks the angry mood
(see above). Admins can force either on someone else: `!marry @user` / `!divorce @user`.

### Leaderboard
`!leaderboard` / `!lb` ranks users by interaction count, showing each user's affection as a /10
rating; the top `leaderboard.topN` get medals. The service also caches the top
`leaderboard.standingTopN` in `bot_state` (refreshed on the command and every
`refreshIntervalMinutes`) so the context builder can cheaply inject a "SERVER STANDING" line for
her most active users.

---

## Configuration reference

All behavior is config-driven; there are no magic numbers in the code. Key blocks:

- **`discord`** — token, clientId, guildId, command `prefix`.
- **`gemini`** — `apiKey`, `models.chat` (multimodal text+vision) and `models.image`, and
  `generation` (temperature, maxOutputTokens, optional thinkingBudget). Image model alternatives
  noted in `config.example.json`.
- **`deepseek`** *(optional)* — `enabled` (master switch for DeepSeek text mode), `apiKey`,
  `baseUrl` (default `https://api.deepseek.com`), `models.chat` (`deepseek-v4-flash` | `deepseek-v4-pro`),
  `thinking` (+ optional `reasoningEffort`), optional `generation` overrides, `retries`. When on,
  all *text* generation routes to DeepSeek and only non-text stays on Gemini.
- **`behavior.respondTo`** — when she replies: `mentions`, `replies`, `dms`, `keywords`,
  `randomReplyChance`, `ignoreBots`, `allowedChannels` (empty = all).
- **`behavior.emojis`** — `useServerEmojis`, `useStickers`, `maxPerMessage`.
- **`behavior.customEmbeds`** — give the bot a `send_embed` tool to post rich embed cards (default on; set `false` to disable).
- **`memory`** — `rollingWindow` (global exchanges remembered), `historyToolMaxFetch` (cap for
  the on-demand history tool).
- **`affection`** — `min`/`max`/`default`, `showFeedback` + `feedbackFormat`, `firstImpression`,
  `tiers`, `maxDeltaPerMessage`.
- **`media`** — `saveDir`, `maxSavedItems`, `allowDownload`.
- **`vision`** — `enabled`, `viewProfilePictures`, `maxImagesPerMessage`, `maxImageBytes`,
  `understandStickers`, `understandCustomEmojis`.
- **`imageGeneration`** — `enabled`, `maxPerMinute`.
- **`documents`** — file reading: `enabled`, `maxPerMessage` (files read per message / tool call),
  `maxBytes` (per-file size cap), `maxTextChars` (text-file truncation), `extractMaxTokens`
  (Gemini's pdf/audio extraction budget in DeepSeek mode), `historySearchLimit` (how far back
  `read_attachment` searches by filename).
- **`webSearch`** — `enabled` (gives the bot a `web_search` tool), `maxResults` (source links
  returned), optional `model` (which Gemini model runs the grounded search; defaults to
  `gemini.models.chat`). Powered by Gemini's Google Search grounding, so it works for DeepSeek turns too.
- **`voice`** — `enabled`, `mode` (`live` | `pipeline`), `liveModel`, `announceSpeakers`, the
  `tts`/STT settings, silence/utterance timings, `greeting`, `logFile`, and **`music`** (`enabled`,
  `ytdlpPath`, `ffmpegPath`) for `!play`.
- **`artifacts`** — `enabled`, `maxPerUser` (cap before oldest is evicted), `profileButton`
  (show the "What I remember" button on `!profile`).
- **`moderation`** *(optional, admin-only)* — `enabled`, `allowDiscordAdmins` (also allow Discord
  Administrators, not just `discord.adminIds`), `protectGuildAdmins` (shield owner/admins/self/
  Administrator-holders from destructive actions), `thinking` (run agentic turns in DeepSeek's
  reasoning mode — on by default; applies under DeepSeek mode), `maxIterations` (tool rounds per
  agentic task), `bulkThreshold` (target count that makes an action "bulk" → needs confirmation),
  `confirmTimeoutSeconds`, `logFile` (audit log). Requires the bot to actually hold the matching
  Discord permissions.
- **`scheduler`** *(optional)* — `enabled` (the admin-only `schedule_message` tool + the background
  delivery loop), `pollIntervalSeconds` (how often it checks for due messages). Queued messages live
  in SQLite, so they survive restarts.
- **`skills`** *(admin-only)* — `enabled` (the `create_skill` / `list_skills` / `read_skill` /
  `remove_skill` tools plus loading of saved skills), `dir` (where skill files live, default
  `skills`). Skill code runs in-process with full bot privileges, so authoring is restricted to
  `discord.adminIds` and new code stays inert until confirmed with a button. See **Skills** above.
- **`moods`** — `enabled`, `file` (mood definitions, default `moods.json`).
- **`marriage`** — `enabled`, `minInteractions` (interactions required to `!marry`, alongside max
  affection), `divorce` (`moodOnDivorce`, `forcedMoodDurationMinutes`).
- **`leaderboard`** — `topN` (medals on the embed), `standingTopN` (context-standing lines),
  `refreshIntervalMinutes`.
- **`rule34`** *(optional, NSFW, off by default)* — the `!r34` command. Access: `enabled`,
  `apiKey` + `userId` (**required together**; the API rejects anonymous requests), `baseUrl`,
  `userAgent`, `timeoutMs`. Gates: `requireNsfwChannel`, `allowInDms`, `allowedChannels`,
  `adminOnly`. Search: `searchLimit`, `sort`, `random`, `resultsPerSearch`, `maxResultsPerSearch`,
  `allowEmptyTags`. Filters: `ratings`, `minScore`, `allowVideo`, `extraTags`, `blacklistTags`
  (+ `maxQueryBlacklist`). Output: `embed`, `embedColor`, `showTags`, `maxTagsShown`, `spoiler`,
  `deleteCommandMessage`. Limits: `cooldownSeconds`, `maxPerMinute`. See **NSFW: Rule34 search**
  above for how the two-pass blacklist works.
- **`files`** — paths to `SYSTEM_INSTRUCTIONS.txt` and the base persona (`basePersona`).
- **`logging.level`** — `error` | `warn` | `info` | `debug` | `trace`. `debug` shows the live
  conversation flow (incoming message, each tool call, the model's thinking, the reply); `trace` also
  dumps the full system prompt + conversation history sent each turn (media bytes redacted). `./start.sh`
  streams all of this to the terminal.
- **`database.path`** — SQLite file location.

> Every key above has an inline `_*_comment` in **`config.example.json`** explaining it in detail —
> that file is the authoritative, always-current reference.

---

## Project layout

```
index.js                 entrypoint (boot, wire services + handlers, login, background timers)
config.json              your real config (local only — gitignored)
config.example.json      documented template (authoritative key reference)
SYSTEM_INSTRUCTIONS.txt  the bot's operating manual (mechanics, tool rules)
moods.json               the bot's global mood definitions (name/emoji/prompt/description)
persona.template.txt     ready-to-fill persona scaffold
personalities/           the persona file(s); the active one's name = the bot's display name
skills/                  self-authored plugins she wrote (one .js per skill; .drafts/ =
                         unconfirmed, .data/ = each skill's persistent json store)
bin/                     bundled yt-dlp.exe (for !play)
data/                    bot.db (SQLite) + media/ (saved gifs/memes) + voice.log
src/
  core/      config, logger, client, bootstrap
  db/        database, migrations, repositories/ (one module per table — plain object literals)
  gemini/    client, generate (provider router), vision (image→text for DeepSeek), reader
             (pdf/audio→text for DeepSeek), image, websearch, embeds (send_embed builder), tools,
             contextBuilder, safety, retry
  deepseek/  client, generate, adapter (OpenAI-compatible text mode; used for text-only turns)
  services/  affection, memory, media, documents (file reading), personality, emoji, block,
             artifacts, moods, leaderboard, rule34 (booru search + filtering for !r34),
             skills (self-authored plugins: draft → confirm → load → dispatch)
  voice/     live (Live API), manager (pipeline STT→LLM→TTS), music (yt-dlp+ffmpeg), tts, audio
  moderation/ guard (auth+protection), tools (declarations), actions (Discord ops), runner
             (classify/queue), confirm (button confirmation), log (audit) — admin-only agentic mod
  scheduler/ background loop that delivers queued schedule_message entries (survives restarts)
  handlers/  messageCreate, interactionCreate, toolDispatcher,
             commands/ (one module per !command), slash/ (/type)
```

The chat pipeline (`src/handlers/messageCreate.js`) is intentionally thin — it orchestrates,
while all real logic lives in `src/services/`.

---

## Notes for maintainers (and AI agents)

Read this before changing code. It captures the architecture, conventions, and hard-won gotchas.

### Running it / dev loop
- **Local-only, single guild.** Secrets live in `config.json` (gitignored). Node 20+ (developed on
  Node 24 / Windows). ESM throughout — **no TypeScript**.
- **The bot runs via `./start.sh`** — it runs `node index.js` in the **foreground** and streams all
  logs live to the terminal while also saving them to `bot.log` (via `tee`); the PID is still written
  to `bot.pid`. Press **Ctrl+C** to stop it, or run **`./stop.sh`** from another terminal. Set
  `logging.level` to `debug`/`trace` to watch the conversation, tool calls, thinking, and full prompts.
  On Windows, run them from **Git Bash**. (To background it instead: `nohup ./start.sh >/dev/null 2>&1 &`.)
- **Almost everything is read at boot**, so after *any* change — code, `config.json`,
  `SYSTEM_INSTRUCTIONS.txt`, a persona file, `moods.json` — **restart**: `./stop.sh && ./start.sh`,
  then `tail bot.log` to confirm boot. (Persona/voice can also be hot-swapped via `!swap_persona` /
  `!voice`.)
- **Never `import ./index.js` in a test script** — it logs in and creates a second bot session
  (double replies). For offline tests, point `cfg.paths.db` at a throwaway file
  (`cfg.paths.db.replace('bot.db','_test.db')`), `initDatabase(cfg)`, and exercise services directly;
  clean up the `_test.db*` files after.
- Native deps that "just work" on Windows via prebuilds/WASM: `better-sqlite3`, `@discordjs/voice`,
  `libsodium-wrappers`, `opusscript`, `prism-media`. Voice **conversation** needs no ffmpeg — audio is
  resampled in pure JS (`src/voice/audio.js`). **Music (`!play`) is the exception**: it shells out to
  external **ffmpeg** (on PATH or `voice.music.ffmpegPath`) + **yt-dlp** (`bin/yt-dlp.exe`).

### Golden rules
- **Nothing hard-coded.** Every tunable goes in `config.json` (+ documented in `config.example.json`).
  Content goes in files: persona = `personalities/*.txt`, moods = `moods.json`,
  bot mechanics/manual = `SYSTEM_INSTRUCTIONS.txt`.
- **Services never write raw SQL** — that lives in `src/db/repositories/*`. Repos are plain object
  literals, so **do NOT use `#private` syntax in a repo** (private fields only work in classes; this
  bit us once). Add a table in `migrations.js` (idempotent `CREATE TABLE IF NOT EXISTS`, or the
  `ensureColumn` helper for new columns) + a repo module.
- **The chat pipeline (`src/handlers/messageCreate.js`) is thin orchestration.** Real logic is in
  `src/services/`, `src/voice/`. Touch the pipeline only to wire a new system in.

### How to add things (follow the existing pattern)
- **Prefix command:** drop `src/handlers/commands/<name>.js` exporting `{ name, execute, aliases?, adminOnly? }`,
  then register it in `src/handlers/commands/index.js`. `execute({ message, args, config, services })`.
  `adminOnly` is gated against `config.discord.adminIds`.
- **Gemini tool:** declare it in `src/gemini/tools.js` (gate on a config toggle), execute it in
  `src/handlers/toolDispatcher.js` (`this.services.*`, side-effects accumulate on `this.outbox`).
  Tools are NOT available in voice (the model is told so).
- **Button:** give it a `customId` like `prefix:action:args`, route it in `src/handlers/interactionCreate.js`
  (the profile's notes button uses the `artifacts:` prefix).
- **Slash command:** add to `src/handlers/slash/`; it auto-registers to the guild on `ClientReady`.
- **Persona:** any `personalities/<Name>.txt`; copy `persona.template.txt`. The file's **basename
  becomes the bot's display name**. Examples should be the bulk of the file.
- **Mood:** add an entry to `moods.json` (key = mood id; `name`, `emoji`, `prompt`, `description`).
  It's offered to the model in `switch_mood` automatically on next boot.

### Key integration points
- **Context assembly:** `src/gemini/contextBuilder.js` `buildSystemInstruction()` is the single place
  the system prompt is assembled (SYSTEM_INSTRUCTIONS → persona → mood →
  affection-tier *or* `[MARRIED]` → server standing → notes → emoji). `messageCreate` gathers the
  inputs and passes them.
- **Affection** (`src/services/affection.js`) is the only thing that moves affection; it applies
  tier bias + clamping, **freezes married users** (returns 0), and renders the footer.
- **State that persists** lives in SQLite (`data/bot.db`): users/affection, global+persona-scoped
  memory, artifacts, blocklist, marriages, saved media, scheduled messages, and `bot_state`
  (current + forced mood, leaderboard cache). Ephemeral state (recent-media buffer, voice sessions,
  filler cache) is in-memory only. **Skills are the exception** — they persist as files in `skills/`,
  not rows, so they stay readable and hand-editable.
- **Skills** (`src/services/skills.js`) own the whole plugin lifecycle: validate-by-import, the
  draft/confirm gate, the event dispatch (`SKILL_EVENTS` — mirrored by one `client.on` per event in
  `index.js`), and the `!<name>` fallthrough from the command router. Their tool declarations live
  in the same file and are appended to the model's toolset only for admins, alongside moderation's.

### Gotchas worth remembering
- **Short Gemini generations need `thinkingBudget: 0`** (pass it via the `generation` override on
  `generate()`). With thinking on + a high `maxOutputTokens` (config is 13000), short tasks
  *intermittently return empty text* — this silently broke profile blurbs once.
- **Voice has two modes** (`config.voice.mode`): `live` (Gemini Live API, audio-in/out, default) and
  `pipeline` (audio-in → chat model → TTS fallback). In live mode, read model audio from
  `modelTurn.parts` **or** `m.data`, never both (doubling = echo/lag). Multi-user audio is mixed into
  one stream with no diarization, so speaker identity is injected as `(Name is speaking)` text.
- **Married users:** affection frozen at max, footer auto-suppressed (delta is 0), `[MARRIED]` block
  replaces the tier framing, `!profile` shows 💍 + ∞. Multiple marriages are intended.
- **`!swap_persona` / `!voice` persist their choice** back into `config.json` via targeted regex edits
  (so they survive restarts) — be careful editing those config values by hand at the same time.
- **Persona examples are TONE ONLY — never write tool syntax in them.** Persona files used to teach
  tool use with `→ adjust_affection: …` arrow lines and `[AFFECTION: …]` footers. The model imitated
  them literally: it *narrated* tool calls instead of making them (so the action silently never
  happened) and fired `adjust_affection` on every message because every example did. All persona
  files are now de-annotated; the model learns *when* to call a tool from each tool's own
  declaration, not from few-shots. Two layers keep it that way:
  1. Authoring guidance and anything tool-shaped belongs in a `[GUIDE] … [/GUIDE]` block or on a
     `//` line — `stripPersonaGuidance()` (`src/services/personality.js`) removes those before the
     persona is ever sent, so they cost zero tokens. **An unclosed `[GUIDE]` strips nothing**, which
     silently ships the whole authoring header as prompt text.
  2. `scrubAnnotations()` (`src/gemini/generate.js`) is the single output scrubber, applied to
     *every* model turn at the source: it deletes arrow lines (`→ -> ➜ ↳ » ⇒`) and both affection-tag
     forms — `[AFFECTION: +2]` and the example-header form `[affection 85 — adoring]`.
     `stripModelFooter()` (chat) and `stripToolAnnotations()` (flavor) are thin re-exports of it, so
     a new generation path gets the scrub for free. If you change the example tag format in the
     persona files, widen that regex to match.

---

## Extending the (already-built) systems

The **voice** system (`src/voice/`) is fully built — see its own README
([voice](src/voice/README.md)). Future ideas drop in cleanly via the patterns above: new moods are
pure `moods.json` content; new commands/tools/buttons are one module each.

For anything event-driven, consider whether it needs code from *you* at all — **Skills** let the bot
write and install it herself (`skills/`, one file per behavior), which is usually faster than adding
a command module and always reversible with `remove_skill`. Reach for a real module when the feature
needs new config keys, a database table, or a tool declaration of its own.

---

## Troubleshooting

- **"Configuration error: Missing required key…"** — fill that key in `config.json`.
- **Bot connects but never replies** — make sure **Message Content Intent** is enabled in the
  Developer Portal, and that you're mentioning/replying to her (or adjust `behavior.respondTo`).
- **`better-sqlite3` failed to install** — ensure Node ≥ 20; on Windows a prebuilt binary should
  download automatically. If it tries to compile, install the build tools or use a Node version
  with a published prebuild.
- **Gemini errors (quota/safety/timeouts)** — she degrades to a short in-character fallback and
  keeps running; check the console logs (set `logging.level` to `debug` for detail).
- **Blank replies on a specific persona** — Gemini's non-configurable `PROHIBITED_CONTENT` filter is
  rejecting that persona's content (no `safetySettings` threshold can disable it). Try a different
  `gemini.models.chat` (e.g. `gemini-flash-latest`) or soften the persona; `logging.level: "debug"`
  logs the block reason.
- **A skill she wrote never runs** — check `list_skills`: if it's under `brokenDrafts` it failed to
  load (ask her to `read_skill` and fix it). If it isn't listed at all, the **Confirm** button was
  never pressed (or timed out) and the draft was discarded — ask her to create it again. Skill events
  only fire in your configured guild, never in DMs, and never for blocked users.
- **`!play` does nothing / "couldn't play that"** — ensure **ffmpeg** is on PATH (or set
  `voice.music.ffmpegPath`) and `bin/yt-dlp.exe` exists (`voice.music.ytdlpPath`). yt-dlp can need
  occasional updates as YouTube changes; replace the binary if extraction starts failing. Run with
  `logging.level: "debug"` to see the yt-dlp/ffmpeg errors.
