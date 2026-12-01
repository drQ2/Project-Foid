// Reader-only Gemini call: turns a document (pdf) or audio file into TEXT for a model that can't
// open files (DeepSeek mode). Mirrors vision.js — Gemini never takes a conversational turn here,
// it's just the reader; the extraction is injected into context in place of the raw file bytes.

import { getGemini } from './client.js';
import { logger } from '../core/logger.js';
import { withRetry } from './retry.js';
import { buildSafetySettings } from './safety.js';

const PROMPTS = {
  pdf:
    'You are the READER for another assistant that cannot open files. Extract this document\'s ' +
    'contents faithfully so they can discuss it in conversation. Preserve the structure (headings, ' +
    'sections, lists, tables as text), include key facts and figures, and QUOTE important passages ' +
    'exactly. If the document is short, reproduce it in full. Stay under ~1500 words. Output ONLY ' +
    'the extraction — no preamble, no commentary.',
  audio:
    'You are the EARS for another assistant that cannot hear. If this audio is speech, produce a ' +
    'faithful transcript (mark speaker changes if audible); if it is music or sound, describe what ' +
    'it sounds like (genre, mood, lyrics if any — quote them). Output ONLY the transcript/description.',
};

// Extract one Gemini file part ({ inlineData: { mimeType, data } }) into text. Never throws.
export async function extractDocument({ config, part, name, kind = 'pdf' }) {
  const ai = getGemini();
  try {
    const response = await withRetry(
      () =>
        ai.models.generateContent({
          model: config.gemini.models.chat,
          contents: [{ role: 'user', parts: [part, { text: PROMPTS[kind] ?? PROMPTS.pdf }] }],
          config: {
            temperature: 0.2,
            maxOutputTokens: config.documents?.extractMaxTokens ?? 3000,
            safetySettings: buildSafetySettings(config),
          },
        }),
      { retries: config.gemini?.retries ?? 2, label: 'doc-extract' },
    );
    let text = '';
    try {
      text = response.text ?? '';
    } catch {
      text = '';
    }
    return text.trim() || `(a file called "${name}" i could not make out)`;
  } catch (err) {
    logger.warn(`document extraction failed (${name}): ${err.message}`);
    return `(a file called "${name}" i could not read)`;
  }
}

export default extractDocument;
