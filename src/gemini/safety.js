// Safety threshold settings for generateContent. These control the CONFIGURABLE safety filter
// (the SAFETY finish reason / HARM_CATEGORY_* ratings). We default to BLOCK_NONE so custom adult
// personas aren't silently blanked. Override via config.gemini.safetySettings, which may be:
//   - a string threshold applied to all categories, e.g. "BLOCK_NONE" or "OFF"
//   - a { CATEGORY: threshold } map for per-category control
//   - a full safetySettings array, passed through verbatim
//
// NOTE: this CANNOT disable Gemini's non-configurable PROHIBITED_CONTENT filter (Google core
// policy, e.g. CSAE). No threshold affects that — it returns finishReason PROHIBITED_CONTENT
// regardless. The only lever there is the prompt/persona content itself.

const CATEGORIES = [
  'HARM_CATEGORY_HARASSMENT',
  'HARM_CATEGORY_HATE_SPEECH',
  'HARM_CATEGORY_SEXUALLY_EXPLICIT',
  'HARM_CATEGORY_DANGEROUS_CONTENT',
  'HARM_CATEGORY_CIVIC_INTEGRITY',
];

export function buildSafetySettings(config) {
  const override = config.gemini?.safetySettings;
  if (Array.isArray(override)) return override; // full passthrough
  const map = override && typeof override === 'object' ? override : {};
  const fallback = typeof override === 'string' ? override : 'BLOCK_NONE';
  return CATEGORIES.map((category) => ({ category, threshold: map[category] ?? fallback }));
}

export default buildSafetySettings;
