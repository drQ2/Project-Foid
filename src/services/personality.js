// Loads the single base persona (the character) and resolves which affection tier a user
// currently sits in. The persona text is the same for everyone; the tier is passed to the
// model each turn so the character self-modulates per its own per-affection guidance.
// Tier boundaries come entirely from config, so they can be re-banded without code changes.

import { readFileSync } from 'node:fs';

import { logger } from '../core/logger.js';

// Author-only guidance is stripped before the persona reaches the model, so it costs zero prompt
// tokens. Two conventions a persona file can use:
//   - a [GUIDE] ... [/GUIDE] block (multi-line how-to / authoring notes), and
//   - any line starting with //  (inline hints next to a field).
// Everything else (the actual character + few-shot examples) is kept verbatim.
export function stripPersonaGuidance(raw) {
  let text = raw.replace(/\[GUIDE\][\s\S]*?\[\/GUIDE\]/gi, '');
  text = text
    .split('\n')
    .filter((line) => !/^\s*\/\//.test(line))
    .join('\n');
  return text.replace(/\n{3,}/g, '\n\n').trim();
}

export class PersonalityService {
  constructor(config) {
    this.tiers = config.affection.tiers;
    this.personaPath = config.paths.basePersona;
    this.personaCache = null;
  }

  // Point at a different persona file at runtime (used by !swap_persona) and drop the cache.
  setPersona(personaPath) {
    this.personaPath = personaPath;
    this.personaCache = null;
  }

  // Find the tier whose [min,max] contains the affection value (falls back to nearest edge).
  tierFor(affection) {
    const match = this.tiers.find((t) => affection >= t.min && affection <= t.max);
    if (match) return match;
    return affection < this.tiers[0].min ? this.tiers[0] : this.tiers[this.tiers.length - 1];
  }

  // Returns the current tier (for naming/feedback) plus the persona text (always the same).
  load(affection) {
    if (this.personaCache === null) {
      try {
        this.personaCache = stripPersonaGuidance(readFileSync(this.personaPath, 'utf8'));
      } catch (err) {
        logger.error(`Could not read base persona ${this.personaPath}:`, err.message);
        this.personaCache = 'You are a friendly, slightly snarky regular in this Discord server.';
      }
    }
    return { tier: this.tierFor(affection), text: this.personaCache };
  }
}

export default PersonalityService;
