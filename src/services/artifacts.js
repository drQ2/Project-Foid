// Artifacts: durable notes the bot saves about a user when it decides a fact is worth
// remembering across conversations. They're injected into context each turn (so the bot
// uses them and avoids re-saving), and surfaced to the user via the profile button.

import { artifactsRepo } from '../db/repositories/artifacts.js';
import { logger } from '../core/logger.js';

export class ArtifactsService {
  constructor(config) {
    this.config = config.artifacts ?? { enabled: false, maxPerUser: 50 };
  }

  // Save a note about a user. Dedupes identical content and evicts the oldest when full.
  remember(userId, content, category) {
    if (!this.config.enabled) return { saved: false, reason: 'artifacts disabled' };
    const text = (content ?? '').trim();
    if (!text) return { saved: false, reason: 'empty note' };

    const existing = artifactsRepo.forUser(userId);
    if (existing.some((a) => a.content.toLowerCase() === text.toLowerCase())) {
      return { saved: false, reason: 'already saved' };
    }

    const cap = this.config.maxPerUser ?? 50;
    while (artifactsRepo.count(userId) >= cap) {
      const oldest = artifactsRepo.oldestForUser(userId);
      if (!oldest) break;
      artifactsRepo.remove(oldest.id);
    }

    const row = artifactsRepo.add(userId, text, category || null);
    logger.debug(`Artifact saved for ${userId}: ${text}`);
    return { saved: true, id: row.id };
  }

  forUser(userId) {
    if (!this.config.enabled) return [];
    return artifactsRepo.forUser(userId);
  }

  // Delete every saved note about a user (used by memory_wipe). Returns rows removed.
  clearForUser(userId) {
    return artifactsRepo.clearForUser(userId);
  }

  // A context block listing what the bot already knows about this user, or '' if none.
  buildContextBlock(userId) {
    if (!this.config.enabled) return '';
    const rows = artifactsRepo.forUser(userId);
    if (!rows.length) return '';
    const lines = rows.map((r) => `- ${r.category ? `(${r.category}) ` : ''}${r.content}`);
    return (
      `# What you remember about this user\n` +
      `Durable notes you've saved about them. Use them naturally, and don't re-save things ` +
      `already listed here.\n${lines.join('\n')}`
    );
  }
}

export default ArtifactsService;
