// Vision-only Gemini call: turns an image into a TEXT description for DeepSeek. Gemini never takes a
// conversational turn — it's just the eyes. The description is injected into the DeepSeek context in
// place of the raw image bytes, so DeepSeek (which can't see) writes the actual reply.

import { getGemini } from './client.js';
import { logger } from '../core/logger.js';
import { withRetry } from './retry.js';
import { buildSafetySettings } from './safety.js';

const DESCRIBE_PROMPT =
  'You are the EYES for another assistant that cannot see images. Describe this image so they can ' +
  'react to it naturally in conversation. Cover: what it shows; any people and their ' +
  'appearance/expression; any TEXT visible (quote it exactly); the kind of image (photo, meme, anime ' +
  'art, screenshot, gif frame, profile picture, sticker); and anything funny, weird, or notable. Be ' +
  'vivid but concise (2–4 sentences). Output ONLY the description — no preamble.';

// Describe a single Gemini image part ({ inlineData: { mimeType, data } }). Never throws.
export async function describeImage({ config, image }) {
  const ai = getGemini();
  try {
    const response = await withRetry(
      () =>
        ai.models.generateContent({
          model: config.gemini.models.chat,
          contents: [{ role: 'user', parts: [image, { text: DESCRIBE_PROMPT }] }],
          config: { temperature: 0.2, maxOutputTokens: 500, safetySettings: buildSafetySettings(config) },
        }),
      { retries: config.gemini?.retries ?? 2, label: 'vision-describe' },
    );
    let text = '';
    try {
      text = response.text ?? '';
    } catch {
      text = '';
    }
    return text.trim() || '(an image i could not make out)';
  } catch (err) {
    logger.warn(`image description failed: ${err.message}`);
    return '(an image i could not load)';
  }
}

export default describeImage;
