// Live voice engine — uses Gemini's Live API (audio-in / audio-out over one streaming WebSocket)
// for real-time, low-latency voice. Replaces the STT->brain->TTS pipeline when
// config.voice.mode === 'live'.
//
// Flow per guild:
//   join VC (selfDeaf:false) -> open Live session (persona = system instruction)
//   receive each speaker's opus -> decode -> 16kHz mono -> MIX all speakers -> stream to Gemini
//   Gemini streams 24kHz audio back -> resample to 48kHz stereo -> play. Interrupts stop playback.
//
// Turn-taking (vadMode "manual", the default): Gemini's server-side automatic VAD is DISABLED and
// WE send activityStart/activityEnd around real speech, using Discord's ground truth of who is
// talking. Why: with several people in a call, the mixed stream almost always carries some sound
// (coughs, "mhm", keyboard bleed, the bot's own voice echoing through open speakers), and server
// VAD treats ALL of it as barge-in — cutting the bot off mid-sentence constantly. With manual
// turns, speech only interrupts her once it's SUSTAINED (bargeInMinMs); short blips are held and
// dropped. When she isn't speaking, a turn opens on the first frame (no added latency), and ends
// after turnSilenceMs of room silence. vadMode "auto" restores the old server-VAD behavior.

import { PassThrough } from 'node:stream';

import {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  StreamType,
  EndBehaviorType,
  VoiceConnectionStatus,
  AudioPlayerStatus,
  entersState,
} from '@discordjs/voice';
import prism from 'prism-media';
import sodium from 'libsodium-wrappers';
import { Modality, Type } from '@google/genai';

import { getGemini } from '../gemini/client.js';
import { logger } from '../core/logger.js';
import { voiceLog } from './log.js';
import { stereoToMono, resampleMono, monoToStereo48k } from './audio.js';

const FRAME_BYTES_16K_MONO = 640; // 320 samples * 2 bytes = 20ms @ 16kHz mono
const SILENCE_FRAME = Buffer.alloc(FRAME_BYTES_16K_MONO);
const MAX_USER_QUEUE = 16000 * 2 * 2; // ~2s of 16kHz mono per user (drop older if backed up)
const MAX_PREROLL_FRAMES = 200; // ~4s of held speech while deciding whether it's a real barge-in

export class LiveVoiceManager {
  constructor({ config, client, services, systemInstructionsText }) {
    this.config = config;
    this.client = client;
    this.services = services;
    this.systemInstructionsText = systemInstructionsText;
    this.sessions = new Map();
    this.sodiumReady = false;
  }

  get cfg() {
    return this.config.voice ?? {};
  }

  // Manual turn-taking is the default; set voice.vadMode to "auto" for the legacy server-VAD flow.
  get manualVad() {
    return (this.cfg.vadMode ?? 'manual') !== 'auto';
  }

  isConnected(guildId) {
    return this.sessions.has(guildId);
  }

  async joinForMember(member) {
    if (!this.cfg.enabled) return { ok: false, error: 'voice is disabled in config' };
    const channel = member?.voice?.channel;
    if (!channel) return { ok: false, error: 'they are not in a voice channel' };
    try {
      await this.join(channel);
      return { ok: true, channel: channel.name };
    } catch (err) {
      logger.error('Live voice join failed:', err?.message ?? err);
      return { ok: false, error: `couldn't join (${err?.message ?? err})` };
    }
  }

  async join(channel) {
    await this.#ensureSodium();
    const guildId = channel.guild.id;
    const existing = this.sessions.get(guildId);
    if (existing && existing.channelId === channel.id) return existing;
    if (existing) this.leave(guildId);

    const connection = joinVoiceChannel({
      channelId: channel.id,
      guildId,
      adapterCreator: channel.guild.voiceAdapterCreator,
      selfDeaf: false,
      selfMute: false,
    });
    const player = createAudioPlayer();
    connection.subscribe(player);
    player.on('error', (err) => logger.warn(`Live voice player error: ${err.message}`));

    const session = {
      connection,
      player,
      channelId: channel.id,
      live: null,
      guild: channel.guild,
      lastSpeaker: null, // last userId we announced to the model (for attribution)
      userQueues: new Map(), // userId -> pending 16kHz mono PCM
      capturing: new Set(),
      mixTimer: null,
      lastVoiceAt: 0,
      outStream: null, // PassThrough feeding current model-audio playback
      inTranscript: '',
      outTranscript: '',
      destroyed: false,
      pendingLeave: false, // set when the model calls leave_vc; we hang up after it finishes talking
      leaveTimer: null,    // fallback force-leave timer
      // Manual turn-taking state (vadMode "manual"):
      activityOpen: false, // we've sent activityStart and are streaming a user turn
      preRoll: [],         // frames held while deciding if speech is a real barge-in
      speechStartAt: 0,    // when the current held speech burst started (0 = none)
      pendingMarker: null, // "(Name is now speaking)" waiting to be sent inside the next activity
    };
    this.sessions.set(guildId, session);

    await entersState(connection, VoiceConnectionStatus.Ready, 20_000).catch(() => {});
    await this.#openLive(session, channel);
    this.#setupReceiver(guildId, session);
    this.#startMixer(session);

    voiceLog('join', { guild: guildId, channel: channel.name, mode: 'live' });
    logger.info(`Joined voice channel "${channel.name}" (live mode).`);
    return session;
  }

  leave(guildId) {
    const session = this.sessions.get(guildId);
    if (!session) return false;
    session.destroyed = true;
    if (session.mixTimer) clearInterval(session.mixTimer);
    if (session.leaveTimer) { clearTimeout(session.leaveTimer); session.leaveTimer = null; }
    try { session.live?.close(); } catch { /* ignore */ }
    try { session.outStream?.destroy(); } catch { /* ignore */ }
    try { session.player.stop(true); } catch { /* ignore */ }
    try { session.connection.destroy(); } catch { /* ignore */ }
    this.sessions.delete(guildId);
    voiceLog('leave', { guild: guildId });
    logger.info('Left voice channel.');
    return true;
  }

  // ---- internals ----

  async #ensureSodium() {
    if (this.sodiumReady) return;
    await sodium.ready;
    this.sodiumReady = true;
  }

  // Reuse the ORIGINAL system prompt (mechanics + VOICE CALLS rules) + the active persona, plus
  // the live affection roster so the bot treats each person correctly. No separate voice prompt.
  #buildSystemInstruction(channel) {
    const persona = this.services.personality.load(this.config.affection.default).text;
    const max = this.config.affection.max;
    const roster = [...channel.members.values()]
      .filter((m) => !m.user.bot)
      .map((m) => {
        const aff = this.services.affection.getAffection(m.id);
        const tier = this.services.personality.tierFor(aff).name;
        return `${m.displayName} — ${aff}/${max} (${tier})`;
      })
      .join('; ');
    return [
      this.systemInstructionsText.trim(),
      `# Your character\n${persona.trim()}`,
      `# This voice call\nYou are in a LIVE voice call right now (follow the VOICE CALLS rules above). ` +
        `You hear everyone through one shared mic and CANNOT tell speakers apart by voice — so NEVER ` +
        `guess who is talking or use someone's name unless a "(Name is now speaking)" marker says so, ` +
        `or they state their own name. When unsure, just address "you" or the room. ` +
        `People here and your current affection toward each: ${roster || 'nobody yet'}. ` +
        `Treat each person by their affection, exactly as you would in text. ` +
        `If anyone asks you to leave, hang up, or disconnect (or the call clearly wraps up), say a ` +
        `quick goodbye out loud and then call the leave_vc tool to actually disconnect.`,
    ].join('\n\n---\n\n');
  }

  async #openLive(session, channel) {
    const ai = getGemini();
    session.live = await ai.live.connect({
      model: this.cfg.liveModel ?? 'gemini-3.1-flash-live-preview',
      config: {
        responseModalities: [Modality.AUDIO],
        systemInstruction: this.#buildSystemInstruction(channel),
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: this.cfg.tts?.voice ?? 'Kore' } },
        },
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        // Sliding-window compression lifts the Live API's fixed session time cap, so a long call
        // doesn't silently die mid-conversation.
        contextWindowCompression: { slidingWindow: {} },
        // Manual turn-taking: we declare user turns ourselves (see #tickManualVad) instead of
        // letting server VAD interrupt the bot on every stray sound in the mixed stream.
        ...(this.manualVad
          ? { realtimeInputConfig: { automaticActivityDetection: { disabled: true } } }
          : {}),
        tools: [
          {
            functionDeclarations: [
              {
                name: 'leave_vc',
                description:
                  'Leave / hang up the voice call you are currently in. Call this when someone asks you ' +
                  'to leave, disconnect, hang up, or clearly wraps up and says goodbye so the call should ' +
                  'end. Say a quick goodbye out loud first, then call it.',
                parameters: { type: Type.OBJECT, properties: {} },
              },
            ],
          },
        ],
      },
      callbacks: {
        onopen: () => logger.debug('Live session open.'),
        onmessage: (m) => this.#onServerMessage(session, m),
        onerror: (e) => logger.warn(`Live session error: ${e?.message ?? e}`),
        onclose: () => logger.debug('Live session closed.'),
      },
    });

    if (this.cfg.greeting) {
      session.live.sendClientContent({
        turns: [{ role: 'user', parts: [{ text: `(You just joined the voice call. ${this.cfg.greeting})` }] }],
        turnComplete: true,
      });
    }
  }

  #setupReceiver(guildId, session) {
    session.connection.receiver.speaking.on('start', (userId) => this.#onUserStart(guildId, userId));
  }

  #onUserStart(guildId, userId) {
    const session = this.sessions.get(guildId);
    if (!session || session.destroyed) return;
    if (userId === this.client.user.id) return;
    if (this.services.block?.isBlocked(userId)) return;
    if (this.client.users.cache.get(userId)?.bot) return;

    // Ground-truth speaker attribution: Discord tells us who started talking, so tell the model.
    // Only on a speaker change, to avoid spamming the stream. In manual-VAD mode the marker must
    // land INSIDE a user turn, so when no activity is open yet it's queued and sent by
    // #openActivity right before the speech frames.
    if (this.cfg.announceSpeakers !== false && session.live && userId !== session.lastSpeaker) {
      session.lastSpeaker = userId;
      const name = session.guild.members.cache.get(userId)?.displayName ?? 'someone';
      const marker = `(${name} is now speaking)`;
      if (this.manualVad && !session.activityOpen) {
        session.pendingMarker = marker;
      } else {
        try {
          session.live.sendRealtimeInput({ text: marker });
        } catch { /* ignore */ }
      }
    }

    if (session.capturing.has(userId)) return;
    session.capturing.add(userId);

    const opusStream = session.connection.receiver.subscribe(userId, {
      end: { behavior: EndBehaviorType.AfterSilence, duration: this.cfg.silenceMs ?? 700 },
    });
    const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
    decoder.on('data', (chunk) => {
      // 48kHz stereo -> 16kHz mono, append to this user's queue (bounded).
      const mono16 = resampleMono(stereoToMono(chunk), 48000, 16000);
      let q = session.userQueues.get(userId) ?? Buffer.alloc(0);
      q = Buffer.concat([q, mono16]);
      if (q.length > MAX_USER_QUEUE) q = q.subarray(q.length - MAX_USER_QUEUE);
      session.userQueues.set(userId, q);
    });
    const done = () => session.capturing.delete(userId);
    decoder.on('end', done);
    decoder.on('error', done);
    opusStream.on('error', done);
    opusStream.pipe(decoder);
  }

  // Every 20ms: mix one frame from all speakers, then hand it to the active turn-taking strategy.
  #startMixer(session) {
    session.mixTimer = setInterval(() => this.tickMixer(session), 20);
  }

  // One 20ms mixer tick. Public (not #private) so the turn-taking state machine can be
  // unit-tested without a live Discord connection — see test/voiceVad.test.js.
  tickMixer(session) {
    if (session.destroyed || !session.live) return;
    const mixed = this.#mixFrame(session);
    if (this.manualVad) this.#tickManualVad(session, mixed);
    else this.#tickAutoVad(session, mixed);
  }

  // Pull one 20ms frame from every speaker's queue and sum them into a single mono frame.
  #mixFrame(session) {
    let mixed = null;
    for (const [uid, q] of session.userQueues) {
      if (q.length >= FRAME_BYTES_16K_MONO) {
        const frame = q.subarray(0, FRAME_BYTES_16K_MONO);
        session.userQueues.set(uid, q.subarray(FRAME_BYTES_16K_MONO));
        if (!mixed) {
          mixed = Buffer.from(frame);
        } else {
          for (let i = 0; i < FRAME_BYTES_16K_MONO; i += 2) {
            const s = Math.max(-32768, Math.min(32767, mixed.readInt16LE(i) + frame.readInt16LE(i)));
            mixed.writeInt16LE(s, i);
          }
        }
      }
    }
    return mixed;
  }

  #sendAudio(session, buf) {
    try {
      session.live.sendRealtimeInput({
        audio: { data: buf.toString('base64'), mimeType: 'audio/pcm;rate=16000' },
      });
    } catch (err) {
      logger.debug(`live send failed: ${err.message}`);
    }
  }

  // Legacy flow (vadMode "auto"): stream everything and let Gemini's server VAD decide turns.
  // Sends a short tail of silence after speech so its turn detection finalizes, then goes quiet.
  #tickAutoVad(session, mixed) {
    const tailMs = this.cfg.silenceTailMs ?? 1500;
    if (mixed) session.lastVoiceAt = Date.now();
    const sendSilence = Date.now() - session.lastVoiceAt < tailMs;
    const out = mixed ?? (sendSilence ? SILENCE_FRAME : null);
    if (out) this.#sendAudio(session, out);
  }

  // True while the bot is audibly talking (still generating, or draining buffered playback).
  #modelSpeaking(session) {
    return Boolean(session.outStream) || session.player.state?.status === AudioPlayerStatus.Playing;
  }

  // Manual flow (default): WE decide when a user turn starts/ends.
  // - Bot quiet + speech → open a turn immediately (no added latency).
  // - Bot talking + speech → hold the frames; only once the speech is SUSTAINED (bargeInMinMs)
  //   does it open a turn — which is what actually interrupts her. Short blips get dropped, so a
  //   cough or an "mhm" can't cut her off. Set voice.bargeIn=false and she always finishes.
  // - If she finishes while someone had already started talking, their held speech is delivered.
  // - A turn ends after turnSilenceMs of room silence.
  #tickManualVad(session, mixed) {
    const now = Date.now();
    const bargeMs = this.cfg.bargeInMinMs ?? 600;
    const endMs = this.cfg.turnSilenceMs ?? 1200;

    if (mixed) session.lastVoiceAt = now;

    if (session.activityOpen) {
      if (mixed) {
        this.#sendAudio(session, mixed);
      } else if (now - session.lastVoiceAt >= endMs) {
        this.#closeActivity(session);
      } else {
        this.#sendAudio(session, SILENCE_FRAME); // keep the stream continuous inside the turn
      }
      return;
    }

    // No activity open.
    if (mixed) {
      if (!session.speechStartAt) session.speechStartAt = now;
      session.preRoll.push(mixed);
      if (session.preRoll.length > MAX_PREROLL_FRAMES) session.preRoll.shift();
      const sustained = now - session.speechStartAt >= bargeMs;
      const bargeAllowed = this.cfg.bargeIn !== false;
      if (!this.#modelSpeaking(session) || (bargeAllowed && sustained)) {
        this.#openActivity(session);
      }
      return;
    }

    // Silence with a held speech burst: deliver it if she just finished talking while it's still
    // fresh; drop it once it's stale (it was a blip she rightly talked through).
    if (session.speechStartAt) {
      if (!this.#modelSpeaking(session) && now - session.lastVoiceAt < endMs) {
        this.#openActivity(session);
      } else if (now - session.lastVoiceAt >= endMs) {
        session.preRoll = [];
        session.speechStartAt = 0;
      }
    }
  }

  // Start a user turn: activityStart, then any queued speaker marker, then the held speech frames.
  // Opening while the model is talking is what triggers the interruption server-side.
  #openActivity(session) {
    try {
      session.live.sendRealtimeInput({ activityStart: {} });
    } catch (err) {
      logger.debug(`live activityStart failed: ${err.message}`);
      return;
    }
    session.activityOpen = true;
    if (session.pendingMarker) {
      try { session.live.sendRealtimeInput({ text: session.pendingMarker }); } catch { /* ignore */ }
      session.pendingMarker = null;
    }
    for (const frame of session.preRoll) this.#sendAudio(session, frame);
    session.preRoll = [];
    session.speechStartAt = 0;
  }

  // End the user turn — the model replies to everything sent since activityStart.
  #closeActivity(session) {
    try {
      session.live.sendRealtimeInput({ activityEnd: {} });
    } catch (err) {
      logger.debug(`live activityEnd failed: ${err.message}`);
    }
    session.activityOpen = false;
  }

  #onServerMessage(session, m) {
    if (session.destroyed) return;

    // Tool calls (e.g. leave_vc) come on their own message — handle and acknowledge them.
    if (m.toolCall?.functionCalls?.length) {
      this.#handleToolCalls(session, m.toolCall.functionCalls);
      return;
    }

    const sc = m.serverContent;

    // Barge-in: the user started talking over the model — stop playback immediately.
    if (sc?.interrupted) {
      this.#stopPlayback(session);
      return;
    }

    // Model audio (24kHz mono PCM) — stream it out, resampled to 48kHz stereo.
    // NOTE: m.data is the SDK's aggregate of the same inlineData parts — use ONE source, not both,
    // or the audio plays doubled (repeats + lags).
    let pcm24 = null;
    for (const p of sc?.modelTurn?.parts ?? []) {
      if (p.inlineData?.data) {
        const b = Buffer.from(p.inlineData.data, 'base64');
        pcm24 = pcm24 ? Buffer.concat([pcm24, b]) : b;
      }
    }
    if (!pcm24 && m.data) pcm24 = Buffer.from(m.data, 'base64');
    if (pcm24) {
      if (!session.outStream) this.#startPlayback(session);
      session.outStream.write(monoToStereo48k(pcm24, 24000));
    }

    // Accumulate transcripts for the log (voice-only — not posted anywhere).
    if (sc?.inputTranscription?.text) session.inTranscript += sc.inputTranscription.text;
    if (sc?.outputTranscription?.text) session.outTranscript += sc.outputTranscription.text;

    if (sc?.turnComplete) {
      if (session.inTranscript.trim()) voiceLog('heard', { text: session.inTranscript.trim() });
      if (session.outTranscript.trim()) voiceLog('spoke', { text: session.outTranscript.trim() });
      session.inTranscript = '';
      session.outTranscript = '';
      this.#endPlayback(session);

      // The model asked to leave and has now finished its goodbye turn — hang up, after a short
      // grace so the last buffered audio actually plays out.
      if (session.pendingLeave) {
        session.pendingLeave = false;
        if (session.leaveTimer) { clearTimeout(session.leaveTimer); session.leaveTimer = null; }
        const guildId = session.guild.id;
        setTimeout(() => this.leave(guildId), this.cfg.leaveGraceMs ?? 1500);
      }
    }
  }

  // Execute live-session tool calls. Currently just leave_vc: acknowledge it, then disconnect once
  // the model finishes speaking (handled on turnComplete, with a fallback timer in case it doesn't).
  #handleToolCalls(session, calls) {
    const responses = [];
    for (const call of calls) {
      if (call.name === 'leave_vc') {
        session.pendingLeave = true;
        if (!session.leaveTimer) {
          session.leaveTimer = setTimeout(() => this.leave(session.guild.id), this.cfg.leaveMaxWaitMs ?? 8000);
        }
        voiceLog('tool', { name: 'leave_vc' });
        responses.push({ id: call.id, name: call.name, response: { success: true, note: 'leaving the call' } });
      } else {
        responses.push({ id: call.id, name: call.name, response: { error: `unknown tool: ${call.name}` } });
      }
    }
    try {
      session.live?.sendToolResponse({ functionResponses: responses });
    } catch (err) {
      logger.debug(`live tool response failed: ${err.message}`);
    }
  }

  #startPlayback(session) {
    session.outStream = new PassThrough();
    session.player.play(createAudioResource(session.outStream, { inputType: StreamType.Raw }));
  }

  #endPlayback(session) {
    if (session.outStream) {
      session.outStream.end();
      session.outStream = null;
    }
  }

  #stopPlayback(session) {
    try { session.player.stop(true); } catch { /* ignore */ }
    if (session.outStream) {
      try { session.outStream.destroy(); } catch { /* ignore */ }
      session.outStream = null;
    }
  }
}

export default LiveVoiceManager;
