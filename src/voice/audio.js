// Raw-PCM helpers — no ffmpeg needed.
// Discord voice receive gives us 48kHz stereo s16le PCM (via the opus decoder). Gemini TTS gives
// us mono s16le PCM at 24kHz. These functions convert between what each side needs.

// Wrap raw PCM in a minimal WAV container (so Gemini STT gets a self-describing file).
export function pcmToWav(pcm, { sampleRate = 16000, channels = 1, bitsPerSample = 16 } = {}) {
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // fmt chunk size
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

// Downmix interleaved 48kHz stereo s16le -> mono s16le (average the channels). Used before STT.
export function stereoToMono(stereo) {
  const out = Buffer.alloc(stereo.length / 2);
  for (let i = 0, o = 0; i + 4 <= stereo.length; i += 4, o += 2) {
    const l = stereo.readInt16LE(i);
    const r = stereo.readInt16LE(i + 2);
    out.writeInt16LE((l + r) >> 1, o);
  }
  return out;
}

// Convert mono s16le PCM at srcRate -> 48kHz INTERLEAVED STEREO s16le, which Discord plays
// directly via StreamType.Raw (no ffmpeg). Linear interpolation upsample, then duplicate channels.
export function monoToStereo48k(monoPcm, srcRate) {
  const srcSamples = Math.floor(monoPcm.length / 2);
  if (srcSamples === 0) return Buffer.alloc(0);
  const ratio = 48000 / srcRate;
  const dstSamples = Math.floor(srcSamples * ratio);
  const out = Buffer.alloc(dstSamples * 4); // stereo, 2 bytes/sample/channel
  for (let i = 0; i < dstSamples; i++) {
    const srcPos = i / ratio;
    const i0 = Math.floor(srcPos);
    const i1 = Math.min(i0 + 1, srcSamples - 1);
    const frac = srcPos - i0;
    const s0 = monoPcm.readInt16LE(i0 * 2);
    const s1 = monoPcm.readInt16LE(i1 * 2);
    const s = Math.max(-32768, Math.min(32767, Math.round(s0 + (s1 - s0) * frac)));
    out.writeInt16LE(s, i * 4); // left
    out.writeInt16LE(s, i * 4 + 2); // right
  }
  return out;
}

// Resample mono s16le PCM from srcRate to dstRate (linear). Used to shrink STT uploads to 16kHz.
export function resampleMono(pcm, srcRate, dstRate) {
  if (srcRate === dstRate) return pcm;
  const srcSamples = Math.floor(pcm.length / 2);
  if (srcSamples === 0) return Buffer.alloc(0);
  const ratio = dstRate / srcRate;
  const dstSamples = Math.floor(srcSamples * ratio);
  const out = Buffer.alloc(dstSamples * 2);
  for (let i = 0; i < dstSamples; i++) {
    const sp = i / ratio;
    const i0 = Math.floor(sp);
    const i1 = Math.min(i0 + 1, srcSamples - 1);
    const f = sp - i0;
    const s0 = pcm.readInt16LE(i0 * 2);
    const s1 = pcm.readInt16LE(i1 * 2);
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s0 + (s1 - s0) * f))), i * 2);
  }
  return out;
}

// Parse the sample rate out of a Gemini audio mimeType like "audio/L16;codec=pcm;rate=24000".
export function sampleRateFromMime(mimeType, fallback = 24000) {
  const m = /rate=(\d+)/.exec(mimeType ?? '');
  return m ? Number(m[1]) : fallback;
}
