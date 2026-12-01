// VoiceManager — joins/leaves voice channels and runs the full voice loop:
//   receive (per user) -> decode opus -> STT (Gemini) -> persona brain -> TTS (Gemini) -> play.
// Handles MULTIPLE users: each speaker is captured independently; their finished utterances are
// queued and answered one at a time (the bot can only speak once at a time).

import { Readable } from 'node:stream';

import {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  StreamType,
  EndBehaviorType,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  entersState,
} from '@discordjs/voice';
import prism from 'prism-media';
import sodium from 'libsodium-wrappers';

import { logger } from '../core/logger.js';
import { synthesize } from './tts.js';
import { generateVoiceReply } from './brain.js';
import { voiceLog } from './log.js';
import { monoToStereo48k, stereoToMono, resampleMono, pcmToWav } from './audio.js';

const BYTES_PER_SEC_48K_STEREO = 48000 * 2 * 2; // 48kHz * 16-bit * 2ch

export class VoiceManager {
  constructor({ config, client, services, systemInstructionsText }) {
    this.config = config;
    this.client = client;
    this.services = services;
    this.systemInstructionsText = systemInstructionsText;
    this.sessions = new Map(); // guildId -> session
    this.sodiumReady = false;
    this.fillerCache = new Map(); // text -> 48k stereo PCM buffer ("hmm", "um", ...)
    this.fillersWarming = false;
  }

  get cfg() {
    return this.config.voice ?? {};
  }

  isConnected(guildId) {
    return this.sessions.has(guildId);
  }

  // Join the VC a member is currently in.
  async joinForMember(member) {
    if (!this.cfg.enabled) return { ok: false, error: 'voice is disabled in config' };
    const channel = member?.voice?.channel;
    if (!channel) return { ok: false, error: 'they are not in a voice channel' };
    try {
      await this.join(channel);
      return { ok: true, channel: channel.name };
    } catch (err) {
      logger.error('Voice join failed:', err?.message ?? err);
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
      selfDeaf: false, // must hear to transcribe
      selfMute: false,
    });
    const player = createAudioPlayer();
    connection.subscribe(player);
    player.on('error', (err) => logger.warn(`Voice player error: ${err.message}`));

    const session = {
      connection,
      player,
      channelId: channel.id,
      capturing: new Set(),
      queue: [],
      processing: false,
      history: [],
      destroyed: false,
    };
    this.sessions.set(guildId, session);

    await entersState(connection, VoiceConnectionStatus.Ready, 20_000).catch(() => {});
    this.#setupReceiver(guildId, session);
    this.#watchConnection(guildId, session);
    this.#ensureFillers().catch(() => {}); // pre-synthesize backchannel fillers (once)

    voiceLog('join', { guild: guildId, channel: channel.name });
    logger.info(`Joined voice channel "${channel.name}".`);

    if (this.cfg.greeting) this.#speak(session, this.cfg.greeting).catch(() => {});
    return session;
  }

  leave(guildId) {
    const session = this.sessions.get(guildId);
    if (!session) return false;
    session.destroyed = true;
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

  #watchConnection(guildId, session) {
    session.connection.on(VoiceConnectionStatus.Disconnected, async () => {
      try {
        await Promise.race([
          entersState(session.connection, VoiceConnectionStatus.Signalling, 5_000),
          entersState(session.connection, VoiceConnectionStatus.Connecting, 5_000),
        ]);
        // recovering — let it reconnect
      } catch {
        this.leave(guildId);
      }
    });
  }

  #setupReceiver(guildId, session) {
    const receiver = session.connection.receiver;
    receiver.speaking.on('start', (userId) => this.#onUserStart(guildId, userId));
  }

  #onUserStart(guildId, userId) {
    const session = this.sessions.get(guildId);
    if (!session || session.destroyed) return;
    if (userId === this.client.user.id) return; // never process our own audio
    if (this.services.block?.isBlocked(userId)) return; // blocked users are ignored here too
    const cachedUser = this.client.users.cache.get(userId);
    if (cachedUser?.bot) return;
    if (session.capturing.has(userId)) return; // already capturing this speaker
    session.capturing.add(userId);

    const opusStream = session.connection.receiver.subscribe(userId, {
      end: { behavior: EndBehaviorType.AfterSilence, duration: this.cfg.silenceMs ?? 1000 },
    });
    const decoder = new prism.opus.Decoder({ rate: 48000, channels: 2, frameSize: 960 });
    const chunks = [];
    let bytes = 0;
    const maxBytes = (this.cfg.maxUtteranceSec ?? 30) * BYTES_PER_SEC_48K_STEREO;

    const finish = () => {
      if (!session.capturing.has(userId)) return;
      session.capturing.delete(userId);
      const stereo = Buffer.concat(chunks);
      // Ignore blips under ~0.4s.
      if (stereo.length < BYTES_PER_SEC_48K_STEREO * 0.4) return;
      session.queue.push({ userId, stereo });
      this.#drain(guildId);
    };

    opusStream.on('error', () => session.capturing.delete(userId));
    decoder.on('error', () => session.capturing.delete(userId));
    decoder.on('data', (d) => {
      if (bytes < maxBytes) {
        chunks.push(d);
        bytes += d.length;
      }
    });
    decoder.on('end', finish);
    opusStream.pipe(decoder);
  }

  async #drain(guildId) {
    const session = this.sessions.get(guildId);
    if (!session || session.processing) return;
    session.processing = true;
    try {
      while (session.queue.length && !session.destroyed) {
        const { userId, stereo } = session.queue.shift();
        await this.#handleUtterance(guildId, session, userId, stereo).catch((err) =>
          logger.warn(`voice utterance failed: ${err.message}`),
        );
      }
    } finally {
      session.processing = false;
    }
  }

  async #handleUtterance(guildId, session, userId, stereo) {
    if (session.destroyed) return;
    // 48k stereo -> 16k mono WAV, sent DIRECTLY to the multimodal model (audio-in, text-out).
    // No separate speech-to-text call — one round-trip instead of two.
    const mono16 = resampleMono(stereoToMono(stereo), 48000, 16000);
    if (mono16.length < 16000 * 0.4 * 2) return; // < ~0.4s, ignore noise blips
    const wav = pcmToWav(mono16, { sampleRate: 16000, channels: 1 });

    const speaker = (await this.client.users.fetch(userId).catch(() => null)) ?? { id: userId, username: 'someone' };
    voiceLog('heard', { user: speaker.username, userId, audio: true });

    // Immediate "thinking" sound so there's no dead air while the reply is generated + synthesized.
    this.#playFiller(session);

    const reply = await generateVoiceReply({
      config: this.config,
      services: this.services,
      systemInstructionsText: this.systemInstructionsText,
      speaker,
      audio: { data: wav.toString('base64'), mimeType: 'audio/wav' },
    });
    if (!reply) return;

    voiceLog('spoke', { user: speaker.username, text: reply });
    await this.#speak(session, reply);
  }

  // Pre-synthesize the filler phrases once (in the bot's TTS voice) so they're instant to play.
  async #ensureFillers() {
    if (this.fillersWarming) return;
    const fillers = this.cfg.fillers ?? [];
    if (!fillers.length) return;
    this.fillersWarming = true;
    try {
      for (const text of fillers) {
        if (this.fillerCache.has(text)) continue;
        const tts = await synthesize({ config: this.config, text });
        if (tts) {
          const buf = monoToStereo48k(tts.pcm, tts.sampleRate);
          if (buf.length) this.fillerCache.set(text, buf);
        }
      }
      logger.debug(`Voice fillers cached: ${this.fillerCache.size}`);
    } finally {
      this.fillersWarming = false;
    }
  }

  // Fire-and-forget: play a random cached filler now. It plays during STT/brain/TTS and gets
  // seamlessly interrupted when the real reply is ready.
  #playFiller(session) {
    if (session.destroyed) return;
    const bufs = [...this.fillerCache.values()];
    if (!bufs.length) return;
    const buf = bufs[Math.floor(Math.random() * bufs.length)];
    try {
      session.player.play(createAudioResource(Readable.from(buf), { inputType: StreamType.Raw }));
    } catch { /* ignore */ }
  }

  async #speak(session, text) {
    if (session.destroyed) return;
    const tts = await synthesize({ config: this.config, text });
    if (!tts) return;
    const stereo48 = monoToStereo48k(tts.pcm, tts.sampleRate);
    if (!stereo48.length) return;

    const resource = createAudioResource(Readable.from(stereo48), { inputType: StreamType.Raw });
    session.player.play(resource);
    await entersState(session.player, AudioPlayerStatus.Playing, 5_000).catch(() => {});
    await entersState(session.player, AudioPlayerStatus.Idle, (this.cfg.maxUtteranceSec ?? 30) * 1000 + 15_000).catch(
      () => {},
    );
  }
}

export default VoiceManager;
