// Image generation wrapper. Calls the configured image model, pulls the inline image
// bytes out of the response, and returns a Buffer the pipeline turns into a Discord
// attachment. Enforces a simple per-minute rate limit.

import { getGemini } from './client.js';
import { logger } from '../core/logger.js';
import { withRetry } from './retry.js';

// Sliding-window timestamps of recent generations (process-local).
const recent = [];

function underRateLimit(maxPerMinute) {
  const cutoff = Date.now() - 60_000;
  while (recent.length && recent[0] < cutoff) recent.shift();
  return recent.length < maxPerMinute;
}

/**
 * Generate a new image, or EDIT existing ones when `images` (inline-data parts) are supplied —
 * the image model transforms the inputs according to the prompt.
 * @returns {Promise<{ buffer: Buffer, mimeType: string } | { error: string }>}
 */
export async function generateImage({ config, prompt, aspectRatio, images }) {
  if (!config.imageGeneration?.enabled) {
    return { error: 'image generation is disabled' };
  }
  const max = config.imageGeneration.maxPerMinute ?? 5;
  if (!underRateLimit(max)) {
    logger.warn(`Image request hit the per-minute rate limit (${max}/min).`);
    return { error: `image rate limit reached (${max}/min)` };
  }
  recent.push(Date.now());

  const ai = getGemini();
  const genConfig = {};
  if (aspectRatio) {
    // Supported by the image models via imageConfig.
    genConfig.imageConfig = { aspectRatio };
  }

  // Build the request parts: any input images first (for editing), then the prompt text.
  // With no images this is a plain text-to-image generation.
  const inputImages = (Array.isArray(images) ? images : []).filter((p) => p?.inlineData?.data);
  const contents = [...inputImages, { text: prompt }];

  try {
    const response = await withRetry(
      () =>
        ai.models.generateContent({
          model: config.gemini.models.image,
          contents,
          config: genConfig,
        }),
      { retries: config.gemini.retries ?? 2, label: inputImages.length ? 'image-edit' : 'image-gen' },
    );
    if (inputImages.length) logger.debug(`Image edit: ${inputImages.length} input image(s).`);

    const cand = response.candidates?.[0];
    for (const part of cand?.content?.parts ?? []) {
      if (part.inlineData?.data) {
        return {
          buffer: Buffer.from(part.inlineData.data, 'base64'),
          mimeType: part.inlineData.mimeType ?? 'image/png',
        };
      }
    }
    // No image came back — surface WHY (refusal text, finish reason, safety block) so it's
    // diagnosable and the bot can explain itself instead of silently failing.
    const textBack = (cand?.content?.parts ?? []).filter((p) => p.text).map((p) => p.text).join(' ').trim();
    const finish = cand?.finishReason;
    const blocked = response.promptFeedback?.blockReason;
    logger.warn(
      `Image model returned no image. finishReason=${finish ?? 'n/a'} block=${blocked ?? 'n/a'}` +
        (textBack ? ` text="${textBack.slice(0, 200)}"` : ''),
    );
    return { error: textBack ? `the model declined: ${textBack.slice(0, 160)}` : 'no image was produced' };
  } catch (err) {
    logger.error('Image generation failed:', err?.message ?? err);
    return { error: 'image generation failed (network or API error)' };
  }
}

export default generateImage;
