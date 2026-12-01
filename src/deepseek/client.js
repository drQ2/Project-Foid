// This file was written by deepseek-v4-flash.

// DeepSeek client config holder. DeepSeek's API is OpenAI-compatible plain HTTP, so there is no
// SDK to instantiate — we call it with the global `fetch` (Node >= 20). This module just resolves
// and holds the endpoint + key + model once at boot, and reports whether "DeepSeek mode" is on.
//
// When deepseek.enabled is false (or the block is absent), `client` stays null and the whole app
// behaves exactly as before — every text generation goes to Gemini.

let client = null;

export function initDeepseek(config) {
  const ds = config.deepseek ?? {};
  if (!ds.enabled) {
    client = null;
    return null;
  }
  if (!ds.apiKey) {
    // config.js validation should have caught this already; guard anyway.
    throw new Error('deepseek.enabled is true but deepseek.apiKey is missing.');
  }
  const baseUrl = (ds.baseUrl ?? 'https://api.deepseek.com').replace(/\/+$/, '');
  client = {
    apiKey: ds.apiKey,
    baseUrl,
    model: ds.models?.chat ?? 'deepseek-v4-flash',
  };
  return client;
}

// Returns the resolved client ({ apiKey, baseUrl, model }) or null when DeepSeek mode is off.
export function getDeepseek() {
  return client;
}

// True when DeepSeek mode is active — the router uses this to decide where text-only turns go.
export function deepseekEnabled() {
  return client !== null;
}

export default { initDeepseek, getDeepseek, deepseekEnabled };
