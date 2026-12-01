// GoogleGenAI client. The new unified SDK (@google/genai).

import { GoogleGenAI } from '@google/genai';

let ai = null;

export function initGemini(config) {
  if (ai) return ai;
  ai = new GoogleGenAI({ apiKey: config.gemini.apiKey });
  return ai;
}

export function getGemini() {
  if (!ai) throw new Error('Gemini client not initialized. Call initGemini(config) first.');
  return ai;
}

export default { initGemini, getGemini };
