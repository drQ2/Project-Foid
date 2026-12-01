// MusicService — plays audio from a link (YouTube + any yt-dlp-supported site) into a guild's voice
// channel. Pipeline: yt-dlp streams bestaudio to stdout -> ffmpeg transcodes to 48kHz s16le stereo
// -> @discordjs/voice. Independent of the live AI voice; one playback connection per guild.

import { spawn } from 'node:child_process';
import { resolve, isAbsolute } from 'node:path';

import {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  StreamType,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  entersState,
  getVoiceConnection,
} from '@discordjs/voice';
import prism from 'prism-media';
import sodium from 'libsodium-wrappers';

import { logger } from '../core/logger.js';

const URL_RE = /^https?:\/\//i;

export class MusicService {
  constructor({ config }) {
    this.config = config;
    const m = config.voice?.music ?? {};
    const ytPath = m.ytdlpPath ?? 'bin/yt-dlp.exe';
    this.ytdlp = isAbsolute(ytPath) ? ytPath : resolve(config.paths.root, ytPath);
    if (m.ffmpegPath) process.env.FFMPEG_PATH = m.ffmpegPath; // else prism-media auto-detects on PATH
    this.guilds = new Map(); // guildId -> { connection, player, yt, transcoder }
    this.sodiumReady = false;
  }

  // Play a link/search in the member's current voice channel. Returns { ok, title?, error? }.
  async play(member, query) {
    if (!this.config.voice?.music?.enabled) return { ok: false, error: 'music is disabled in config' };
    const channel = member?.voice?.channel;
    if (!channel) return { ok: false, error: 'you need to be in a voice channel first' };

    const source = URL_RE.test(query) ? query : `ytsearch1:${query}`;
    await this.#ensureSodium();

    // Title (best-effort, short timeout) for a nicer reply.
    const title = (await this.#fetchTitle(source)) ?? 'your track';

    try {
      const guildId = channel.guild.id;
      let state = this.guilds.get(guildId);

      // (Re)use a connection for this channel; replace if we're in a different channel.
      let connection = getVoiceConnection(guildId);
      if (!connection || state?.connection?.joinConfig?.channelId !== channel.id) {
        if (state) this.#stopProcesses(state);
        connection = joinVoiceChannel({
          channelId: channel.id,
          guildId,
          adapterCreator: channel.guild.voiceAdapterCreator,
          selfDeaf: true,
          selfMute: false,
        });
        await entersState(connection, VoiceConnectionStatus.Ready, 20_000).catch(() => {});
      }

      const player = state?.player ?? createAudioPlayer();
      if (!state) {
        player.on('error', (err) => logger.warn(`Music player error: ${err.message}`));
        connection.subscribe(player);
      } else {
        this.#stopProcesses(state); // stop whatever was playing before
      }

      // yt-dlp (stdout) -> ffmpeg -> raw PCM resource.
      const yt = spawn(
        this.ytdlp,
        ['-f', 'bestaudio[ext=webm]/bestaudio/best', '--no-playlist', '-o', '-', '-q', '--no-warnings', source],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      yt.on('error', (err) => logger.warn(`yt-dlp spawn failed: ${err.message}`));
      yt.stderr.on('data', (d) => logger.debug(`yt-dlp: ${String(d).trim()}`));

      const transcoder = new prism.FFmpeg({
        args: ['-i', '-', '-analyzeduration', '0', '-loglevel', '0', '-f', 's16le', '-ar', '48000', '-ac', '2'],
      });
      yt.stdout.pipe(transcoder);

      const resource = createAudioResource(transcoder, { inputType: StreamType.Raw });
      player.play(resource);

      this.guilds.set(guildId, { connection, player, yt, transcoder });
      logger.info(`Music: playing "${title}" in "${channel.name}".`);
      return { ok: true, title };
    } catch (err) {
      logger.error(`Music play failed: ${err.message}`);
      return { ok: false, error: err.message };
    }
  }

  // Stop + disconnect entirely.
  leave(guildId) {
    const state = this.guilds.get(guildId);
    if (!state) return false;
    this.#stopProcesses(state);
    try { state.player.stop(true); } catch { /* ignore */ }
    try { state.connection.destroy(); } catch { /* ignore */ }
    this.guilds.delete(guildId);
    logger.info('Music: left voice channel.');
    return true;
  }

  // ---- internals ----

  async #ensureSodium() {
    if (this.sodiumReady) return;
    await sodium.ready;
    this.sodiumReady = true;
  }

  #stopProcesses(state) {
    try { state.yt?.kill('SIGKILL'); } catch { /* ignore */ }
    try { state.transcoder?.destroy(); } catch { /* ignore */ }
    state.yt = null;
    state.transcoder = null;
  }

  // Resolve a human title via yt-dlp --print (best-effort, capped).
  #fetchTitle(source) {
    return new Promise((res) => {
      let out = '';
      let done = false;
      const finish = (v) => { if (!done) { done = true; res(v); } };
      try {
        const p = spawn(this.ytdlp, ['--no-playlist', '--print', '%(title)s', '--skip-download', source], { windowsHide: true });
        p.stdout.on('data', (d) => (out += d));
        p.on('close', () => finish(out.trim().split('\n')[0] || null));
        p.on('error', () => finish(null));
        setTimeout(() => { try { p.kill(); } catch { /* ignore */ } finish(out.trim().split('\n')[0] || null); }, 12_000);
      } catch {
        finish(null);
      }
    });
  }
}

export default MusicService;
