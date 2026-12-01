// The generate → dispatch-tools → feed-results-back loop, extracted from the chat pipeline so it's
// a single testable unit. Runs until the model stops calling tools (or the iteration cap is hit),
// accumulating its DISTINCT reply text (models often re-emit their reply after seeing tool results —
// dedupe exact repeats, keep genuine follow-ups). Mutates `contents` (appends model turns + tool
// responses). Side effects (outbox, injected images, moderation) live on the dispatcher.

import { generate } from '../gemini/generate.js';
import { logger } from '../core/logger.js';

export async function runToolLoop({ config, systemInstruction, contents, tools, generation, dispatcher, maxIterations }) {
  const replySegments = [];
  const addReply = (text) => {
    const t = (text ?? '').trim();
    if (t && !replySegments.includes(t)) replySegments.push(t);
  };

  let pending = true;
  for (let i = 0; i < maxIterations && pending; i++) {
    const { text, functionCalls, modelContent } = await generate({ config, systemInstruction, contents, tools, generation });
    if (text) {
      addReply(text);
      logger.trace(`model text (turn ${i + 1}):\n${text}`);
    }
    if (!functionCalls.length) {
      logger.debug(`  ✓ model finished (turn ${i + 1}, ${text.length} chars of text)`);
      pending = false;
      break;
    }

    for (const call of functionCalls) logger.debug(`  ⚙ tool: ${call.name}(${JSON.stringify(call.args ?? {})})`);
    contents.push(modelContent);
    const responseParts = [];
    for (const call of functionCalls) {
      const resp = await dispatcher.dispatch(call);
      responseParts.push(resp);
      logger.trace(`  ↳ ${call.name} → ${JSON.stringify(resp.functionResponse?.response)}`);
    }
    contents.push({ role: 'user', parts: responseParts });

    // If a tool fetched images (e.g. fetch_pfp), add them as a separate turn so the model can
    // actually see them on the next iteration.
    if (dispatcher.injectedImageParts.length) {
      contents.push({
        role: 'user',
        parts: [{ text: 'Fetched image(s) you can now see and edit:' }, ...dispatcher.injectedImageParts],
      });
      dispatcher.injectedImageParts = [];
    }

    // Same for files fetched by read_attachment (pdf/audio parts the model reads natively).
    if (dispatcher.injectedDocParts?.length) {
      contents.push({
        role: 'user',
        parts: [{ text: 'Fetched file(s) you can now read:' }, ...dispatcher.injectedDocParts],
      });
      dispatcher.injectedDocParts = [];
    }
  }

  // If we exhausted iterations still mid-tool-use, ask once more for a closing line.
  if (pending) {
    const { text } = await generate({ config, systemInstruction, contents, tools, generation });
    addReply(text);
  }

  return { text: replySegments.join('\n\n') };
}

export default runToolLoop;
