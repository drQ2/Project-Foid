// Text-to-speech via Gemini. Returns mono s16le PCM + its sample rate (parsed from the response
// mimeType). The caller resamples to 48kHz stereo for Discord.

import { getGemini } from '../gemini/client.js';
import { withRetry } from '../gemini/retry.js';
import { logger } from '../core/logger.js';
import { sampleRateFromMime } from './audio.js';

/** @returns {Promise<{ pcm: Buffer, sampleRate: number } | null>} */
export async function synthesize({ config, text }) {
  const clean = (text ?? '').trim();
  if (!clean) return null;
  const tts = config.voice?.tts ?? {};
  const ai = getGemini();
  try {
    const res = await withRetry(
      () =>
        ai.models.generateContent({
          model: tts.model ?? 'gemini-2.5-flash-preview-tts',
          contents: [{ parts: [{ text: clean }] }],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: tts.voice ?? 'Kore' } },
            },
          },
        }),
      { retries: config.gemini.retries ?? 2, label: 'tts' },
    );
    const part = res.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
    if (!part) {
      logger.warn('TTS returned no audio.');
      return null;
    }
    return {
      pcm: Buffer.from(part.inlineData.data, 'base64'),
      sampleRate: sampleRateFromMime(part.inlineData.mimeType, tts.sampleRate ?? 24000),
    };
  } catch (err) {
    logger.warn(`TTS failed: ${err?.message ?? err}`);
    return null;
  }
}

export default synthesize;
