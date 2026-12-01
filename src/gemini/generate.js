// Single-shot text+vision generation wrapper. The tool-call LOOP lives in the message
// pipeline (it calls this repeatedly, feeding tool results back in). This function just
// does one model turn and surfaces the text + any function calls + the raw model content
// (needed so the caller can append it to the running `contents` array).

import { getGemini } from './client.js';
import { logger } from '../core/logger.js';
import { withRetry } from './retry.js';
import { buildSafetySettings } from './safety.js';
import { deepseekEnabled } from '../deepseek/client.js';
import { generateDeepseek } from '../deepseek/generate.js';
import { describeImage } from './vision.js';

// Strip leaked persona-example tool annotations and hallucinated affection tags from model text.
// The ONE scrub implementation — flavor.js and the chat pipeline reuse it instead of keeping copies.
export function scrubAnnotations(text) {
  return (text ?? '')
    // Both the "[AFFECTION: +2]" footer form and the "[affection 85 — adoring]" example-header form
    // the model copies out of the persona few-shots. Either one leaks affection internals.
    .replace(/\[affection[:\s][^\]]*\]/gi, '')
    .replace(/^\s*(?:→|->|➜|↳|»|⇒)\s.*$/gim, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// True if ANY content part is media (image/audio/file).
function hasMediaParts(contents) {
  for (const c of contents ?? []) {
    for (const p of c.parts ?? []) {
      if (p?.inlineData || p?.fileData) return true;
    }
  }
  return false;
}

export function isImagePart(p) {
  return Boolean(p?.inlineData && String(p.inlineData.mimeType ?? '').startsWith('image/'));
}

export function hasImageParts(contents) {
  for (const c of contents ?? []) {
    for (const p of c.parts ?? []) {
      if (isImagePart(p)) return true;
    }
  }
  return false;
}

// Replace every image part in `contents` with a text description (Gemini vision → text). Mutates in
// place, so the tool loop only describes each image ONCE (later iterations see plain text). Gemini
// produces NO conversational text here — it's purely the eyes. `describe` is injectable for tests.
export async function describeImagesInPlace(config, contents, describe = describeImage) {
  const jobs = [];
  for (const c of contents ?? []) {
    if (!Array.isArray(c.parts)) continue;
    c.parts.forEach((part, i) => {
      if (!isImagePart(part)) return;
      jobs.push(
        (async () => {
          const desc = await describe({ config, image: part });
          c.parts[i] = { text: `[image shared in chat — visual description: ${desc}]` };
        })(),
      );
    });
  }
  if (jobs.length) {
    logger.debug(`[vision] Gemini describing ${jobs.length} image(s) for DeepSeek…`);
    await Promise.all(jobs);
  }
}

// Provider router — the single entry point the whole codebase imports.
//
// With DeepSeek mode ON, DeepSeek handles ALL conversation and Gemini never takes a turn. When a
// turn carries images, Gemini only DESCRIBES them (vision → text); those descriptions are fed to
// DeepSeek, which writes the reply. Image generation/editing is separate (the image model, called
// directly by the dispatcher). Only genuinely non-image media (e.g. voice-pipeline audio) still
// routes to Gemini. With DeepSeek OFF, everything goes to Gemini as before.
export async function generate(args) {
  if (deepseekEnabled()) {
    if (hasImageParts(args.contents)) {
      await describeImagesInPlace(args.config, args.contents);
    }
    if (!hasMediaParts(args.contents)) {
      const result = await generateDeepseek(args);
      // Same baseline persona-leak scrub Gemini text used to get.
      return { ...result, text: scrubAnnotations(result.text) };
    }
    // Only non-image media remains (audio) — hand that to Gemini's multimodal path.
    return generateGemini(args);
  }
  return generateGemini(args);
}

// One Gemini text+vision turn (the original implementation).
export async function generateGemini({ config, systemInstruction, contents, tools, generation }) {
  const ai = getGemini();
  // Per-call overrides (e.g. voice uses thinkingBudget:0 + small maxOutputTokens for low latency).
  const gen = { ...(config.gemini.generation ?? {}), ...(generation ?? {}) };

  const genConfig = {
    systemInstruction,
    temperature: gen.temperature,
    maxOutputTokens: gen.maxOutputTokens,
    safetySettings: buildSafetySettings(config),
  };

  // thinkingBudget is optional; only send it when explicitly configured.
  if (gen.thinkingBudget !== null && gen.thinkingBudget !== undefined) {
    genConfig.thinkingConfig = { thinkingBudget: gen.thinkingBudget };
  }

  if (tools && tools.length) {
    genConfig.tools = [{ functionDeclarations: tools }];
  }

  const response = await withRetry(
    () =>
      ai.models.generateContent({
        model: config.gemini.models.chat,
        contents,
        config: genConfig,
      }),
    { retries: config.gemini.retries ?? 2, label: 'chat' },
  );

  const functionCalls = response.functionCalls ?? [];
  let text = '';
  try {
    text = response.text ?? '';
  } catch {
    text = '';
  }
  // Permanent leak guard: persona files teach tool use with "→ adjust_affection: …" arrow lines and
  // "[AFFECTION: …]" footers; the model imitates them as literal text. Scrub them from EVERY
  // generation path here at the source (chat, reactions, fight narration, profile blurbs, …).
  text = scrubAnnotations(text);

  // The model's content for this turn — append verbatim to `contents` before adding
  // tool responses, so the conversation stays well-formed across the loop.
  const candidate = response.candidates?.[0];
  const modelContent = candidate?.content ?? { role: 'model', parts: [] };
  const finishReason = candidate?.finishReason ?? null;
  const blockReason = response.promptFeedback?.blockReason ?? null;

  // Surface content blocks loudly — otherwise they manifest as mysterious blank replies.
  if (!text && (blockReason || (finishReason && finishReason !== 'STOP' && finishReason !== 'MAX_TOKENS'))) {
    logger.warn(
      `Gemini returned no text (finishReason=${finishReason ?? '-'}, blockReason=${blockReason ?? '-'}). ` +
        (finishReason === 'PROHIBITED_CONTENT' || blockReason === 'PROHIBITED_CONTENT'
          ? 'This is Google\'s non-configurable PROHIBITED_CONTENT filter — safetySettings cannot disable it; the persona/prompt content is the trigger.'
          : 'Check safetySettings / prompt content.'),
    );
  }

  logger.debug(
    `Gemini turn: ${functionCalls.length} tool call(s), ${text.length} chars of text.`,
  );

  return { text, functionCalls, modelContent, finishReason, blockReason };
}

export default generate;
