// This file was written by deepseek-v4-flash

// One DeepSeek (OpenAI-compatible) chat turn. Deliberately mirrors gemini/generate.js's contract:
// same args in ({ config, systemInstruction, contents, tools, generation }), same tuple out
// ({ text, functionCalls, modelContent, finishReason, blockReason }) — so the router in
// gemini/generate.js can swap providers transparently. This path only ever handles TEXT-ONLY turns;
// anything carrying media goes to Gemini.

import { getDeepseek } from './client.js';
import { logger } from '../core/logger.js';
import { withRetry } from '../gemini/retry.js'; // provider-agnostic: handles network blips + 5xx
import { contentsToMessages, toolsToOpenAI, responseToGemini } from './adapter.js';

export async function generateDeepseek({ config, systemInstruction, contents, tools, generation }) {
  const client = getDeepseek();
  if (!client) throw new Error('DeepSeek is not enabled/initialized.');

  const ds = config.deepseek ?? {};
  // Per-call overrides win; then a DeepSeek-specific generation block; then the shared gemini
  // generation block (so existing temperature/length tuning still applies if you set nothing extra).
  const gen = {
    ...(config.gemini?.generation ?? {}),
    ...(ds.generation ?? {}),
    ...(generation ?? {}),
  };

  // Thinking: a per-call override (generation.thinking) wins over the deepseek.thinking default.
  // It's OFF by default for chat (fastest/cheapest) but enabled per-turn for moderation runs, which
  // benefit from reasoning. The adapter replays reasoning_content across the tool loop to satisfy
  // DeepSeek's thinking-mode contract.
  //
  // Footgun guard: `thinkingBudget: 0` is Gemini's "thinking off" knob. If a caller sets it (a short
  // flavor generation) without the DeepSeek-specific `thinking:false`, honor the intent here so the
  // reasoning doesn't eat a tiny token budget and return empty (the MAX_TOKENS bug we kept hitting).
  const thinkingOn =
    generation?.thinking ?? (generation?.thinkingBudget === 0 ? false : ds.thinking) ?? false;

  const body = {
    model: ds.models?.chat ?? client.model,
    messages: contentsToMessages(systemInstruction, contents),
    stream: false,
    thinking: { type: thinkingOn ? 'enabled' : 'disabled' },
  };
  if (gen.temperature !== undefined && gen.temperature !== null) body.temperature = gen.temperature;
  if (gen.maxOutputTokens !== undefined && gen.maxOutputTokens !== null) body.max_tokens = gen.maxOutputTokens;
  const effort = generation?.reasoningEffort ?? ds.reasoningEffort;
  if (thinkingOn && effort) body.reasoning_effort = effort;

  const openaiTools = toolsToOpenAI(tools);
  if (openaiTools) body.tools = openaiTools;

  const url = `${client.baseUrl}/chat/completions`;

  const data = await withRetry(
    async () => {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${client.apiKey}`,
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        // Put the status in the message so withRetry's transient check (5xx) can match it; 4xx
        // (bad request / auth / safety) is non-transient and re-thrown immediately.
        throw new Error(`DeepSeek API ${res.status} ${res.statusText}: ${errText.slice(0, 300)}`);
      }
      return res.json();
    },
    { retries: ds.retries ?? config.gemini?.retries ?? 2, label: 'deepseek-chat' },
  );

  // Surface the model's chain-of-thought when thinking mode is on (visible at debug/trace).
  const reasoning = data?.choices?.[0]?.message?.reasoning_content;
  if (reasoning) logger.debug(`[deepseek] thinking (${reasoning.length} chars):\n${reasoning}`);

  const result = responseToGemini(data);

  if (!result.text && !result.functionCalls.length) {
    logger.warn(`DeepSeek returned no text and no tool calls (finishReason=${result.finishReason ?? '-'}).`);
  }
  logger.debug(
    `DeepSeek turn: ${result.functionCalls.length} tool call(s), ${result.text.length} chars of text.`,
  );

  return result;
}

export default generateDeepseek;
