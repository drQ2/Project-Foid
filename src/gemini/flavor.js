// Shared helper for short, in-character "flavor" generations (marriage reactions, profile
// blurbs). Centralizes the generation params — crucially,
// "thinking off" as the safe default set for BOTH providers — so no caller can reintroduce the
// MAX_TOKENS empty-reply bug by forgetting a knob. Also owns the fallback on failure/empty output.

import { generate } from './generate.js';
import { logger } from '../core/logger.js';

// The persona-leak scrub lives in generate.js (applied to every model turn at the source);
// re-exported here under its historical name.
export { scrubAnnotations as stripToolAnnotations } from './generate.js';

// Generate one short in-character line from a full system instruction + a user-turn prompt.
//   thinking       — false by default (correct for nearly all flavor lines). When true, thinking is
//                    enabled AND we do NOT cap tokens as tightly (caller should raise maxOutputTokens).
//   guild          — when provided (with services), server emojis in the output are rendered/cleaned.
// Never throws; returns `fallback` on any failure or empty output.
export async function generateFlavor({
  config,
  systemInstruction,
  userText,
  thinking = false,
  maxOutputTokens = 250,
  temperature,
  fallback = '',
  services = null,
  guild = undefined,
}) {
  try {
    const generation = { thinking, maxOutputTokens };
    if (!thinking) generation.thinkingBudget = 0; // turn Gemini thinking off too (DeepSeek honors `thinking`)
    if (temperature != null) generation.temperature = temperature;

    const { text } = await generate({
      config,
      systemInstruction,
      contents: [{ role: 'user', parts: [{ text: userText }] }],
      tools: [],
      generation,
    });

    let out = (text ?? '').trim(); // already scrubbed at the source by generate()
    if (out && services?.emoji && guild !== undefined) out = services.emoji.clean(out, guild);
    return out || fallback;
  } catch (err) {
    logger.warn(`flavor generation failed: ${err.message}`);
    return fallback;
  }
}

// Generates a short, in-character reaction for emotional moments (marriage, divorce), using the
// active persona + current mood + the user's affection tier. `married` colors the framing (pass the
// state AFTER the event — e.g. true right after a wedding, false right after a divorce).
export async function generateReaction({ config, services, userId, username, situation, fallback, married = false }) {
  const affection = services.affection.getAffection(userId);
  const { tier, text: personaText } = services.personality.load(affection);
  const moodPrompt = services.moods?.currentPrompt();

  const systemInstruction =
    `${personaText.trim()}\n\n---\n\n` +
    (moodPrompt ? `Current mood: ${moodPrompt}\n\n` : '') +
    `You're reacting to something ${username} just did. Your affection toward them is ` +
    `${affection}/${config.affection.max} (${married ? 'MARRIED — adoring' : tier.name}). ` +
    `Reply in 1–2 short sentences, fully in character. No markdown, no quotes, no roleplay actions.`;

  return generateFlavor({ config, systemInstruction, userText: situation, maxOutputTokens: 200, fallback });
}

export default { generateFlavor, generateReaction };
