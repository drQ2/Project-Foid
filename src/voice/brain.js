// Turns a heard utterance into a short, speakable reply. Sends the AUDIO directly to the
// multimodal chat model (audio-in, text-out) — no separate speech-to-text step — so it's one
// call instead of two, and the model hears tone, not just words. Persona/affection are applied
// for the (known) speaker. Single-turn: continuity across turns is handled by Live mode; this
// pipeline path answers each utterance fresh.

import { generate } from '../gemini/generate.js';
import { buildSystemInstruction } from '../gemini/contextBuilder.js';
import { usersRepo } from '../db/repositories/users.js';

// Voice behavior rules live in SYSTEM_INSTRUCTIONS.txt (VOICE CALLS); just flag voice mode.
const VOICE_NOTE = '\n\n---\n\nYou are in a LIVE voice call right now — follow the VOICE CALLS rules.';

export async function generateVoiceReply({ config, services, systemInstructionsText, speaker, audio }) {
  services.affection.ensureUser(speaker.id);
  const row = usersRepo.get(speaker.id);
  const { tier, text: personaText } = services.personality.load(row.affection);

  const systemInstruction =
    buildSystemInstruction({
      systemInstructionsText,
      personaText,
      affection: row.affection,
      affectionMax: config.affection.max,
      tierName: tier.name,
      userNotesBlock: services.artifacts.buildContextBlock(speaker.id),
      emojiContext: '',
      firstImpressionNote: null,
      targetUser: { id: speaker.id, label: speaker.username },
    }) + VOICE_NOTE;

  const contents = [
    {
      role: 'user',
      parts: [
        { inlineData: { mimeType: audio.mimeType, data: audio.data } },
        {
          text:
            `(${speaker.username} just said the above out loud. Reply to them in 1–2 short, ` +
            'natural spoken sentences. If there is no clear speech, reply with just ".")',
        },
      ],
    },
  ];

  const { text } = await generate({
    config,
    systemInstruction,
    contents,
    tools: [],
    generation: {
      thinkingBudget: config.voice?.thinkingBudget ?? 0,
      maxOutputTokens: config.voice?.replyMaxTokens ?? 150,
    },
  });

  const reply = (text ?? '').trim().slice(0, config.voice?.replyMaxChars ?? 300);
  return /[a-zA-Z0-9]/.test(reply) ? reply : ''; // skip empty / punctuation-only (no clear speech)
}

export default generateVoiceReply;
