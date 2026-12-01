# Voice / VC

Implemented. The bot can join a voice channel, listen to **multiple users** at once, transcribe
their speech (Gemini STT), reply in persona, and **speak** back (Gemini TTS). It's voice-only —
nothing is posted to text; activity is appended to the log file (`voice.logFile`).

## Modes
- **`live`** (`live.js`, default) — Gemini Live API: native audio-in / audio-out over one realtime
  WebSocket. Lowest latency. Mixes multiple speakers into one stream and injects
  `(Name is speaking)` markers for attribution.
- **`pipeline`** (`manager.js`, fallback) — captured audio is sent DIRECTLY to the multimodal chat
  model (audio-in → text reply, one call, no separate speech-to-text), then spoken via TTS.

## Turn-taking (live mode)
`voice.vadMode` picks who decides when a user turn starts/ends:
- **`manual`** (default) — Gemini's server-side automatic VAD is disabled and `live.js` declares
  turns itself (`activityStart`/`activityEnd`) from Discord's ground-truth speaking events. This is
  the fix for the bot getting **cut off mid-sentence in busy calls**: with server VAD, any sound in
  the mixed stream (coughs, "mhm", keyboard bleed, her own voice echoing through someone's open
  speakers) counted as barge-in and killed her reply. Now, while she's talking, speech must be
  **sustained for `bargeInMinMs`** (default 600ms) before it interrupts her — held in a pre-roll
  buffer so the interrupter's first words aren't lost; short blips are dropped and she talks
  through them. If she finishes while someone had already started, their held speech is delivered.
  While she's quiet, a turn opens on the first frame (no added latency) and ends after
  `turnSilenceMs` (default 1200ms) of room silence. `bargeIn: false` = she always finishes speaking.
- **`auto`** — the legacy flow: stream everything, let Gemini's server VAD detect turns and
  barge-in (`silenceTailMs` of silence is streamed after speech so it finalizes a turn).

Long calls: the session enables sliding-window context compression, lifting the Live API's fixed
session time cap so a call doesn't die mid-conversation.

## Pieces
- `manager.js` — `VoiceManager` (pipeline): join/leave, per-user receive, audio→reply→TTS→playback.
- `live.js` — `LiveVoiceManager` (live): the realtime Live API session + mixer + playback.
- `tts.js` — Gemini text-to-speech (text → mono PCM + sample rate), used by pipeline mode.
- `brain.js` — sends a user's audio straight to the chat model and returns a short spoken reply.
- `audio.js` — PCM helpers (WAV wrap, stereo↔mono, 24kHz mono → 48kHz stereo). No ffmpeg needed.
- `log.js` — appends heard/spoke events to the voice log.

## Entry points
- Tool `join_vc` / `leave_vc` — the bot joins/leaves on its own initiative.
- Command `!join [@user]` — force it into a user's VC (caller's by default). `!leave` to dismiss.

## Flow
join → `selfDeaf:false` connection + audio player → on each speaker, subscribe their opus stream,
decode to PCM, end on silence → downmix → Gemini STT → persona reply → Gemini TTS → resample to
48kHz stereo → play. Utterances are queued so the bot answers one at a time.

## Requirements
- Intent `GuildVoiceStates` (enabled in `src/core/client.js`).
- Bot needs **Connect** + **Speak** permissions in the channel, and must not be server-deafened.
- Your Gemini key needs access to a **TTS model** (`voice.tts.model`); STT uses the chat model.
- Deps: `@discordjs/voice`, `libsodium-wrappers`, `opusscript`, `prism-media` (all installed).

## Config (`voice` block)
`enabled`, `sttModel`, `tts.{model,voice,sampleRate}`, `silenceMs`, `maxUtteranceSec`,
`replyMaxChars`, `historyTurns`, `greeting`, `logFile`.
