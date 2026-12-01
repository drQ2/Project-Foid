// Affection logic: clamping, persistence, per-turn net delta, first impressions, and
// rendering the feedback footer. All numbers come from config.affection.

import { usersRepo } from '../db/repositories/users.js';
import { affectionLogRepo } from '../db/repositories/affectionLog.js';
import { marriagesRepo } from '../db/repositories/marriages.js';
import { logger } from '../core/logger.js';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

export class AffectionService {
  constructor(config) {
    this.config = config.affection;
  }

  // Ensure a row exists. New users start at config default; first-impression flow may
  // overwrite that baseline shortly after.
  ensureUser(userId) {
    return usersRepo.getOrCreate(userId, this.config.default);
  }

  getAffection(userId) {
    const row = usersRepo.get(userId);
    return row ? row.affection : this.config.default;
  }

  // The tier a given affection value currently sits in (falls back to nearest edge).
  tierFor(affection) {
    const tiers = this.config.tiers;
    const match = tiers.find((t) => affection >= t.min && affection <= t.max);
    if (match) return match;
    return affection < tiers[0].min ? tiers[0] : tiers[tiers.length - 1];
  }

  // Affection bias: the user's CURRENT tier skews how much a delta counts. Gains are
  // scaled by the tier's gainMultiplier, losses by its lossMultiplier (defaults 1.0),
  // then rounded to the nearest integer. High tiers reward more / forgive more; low
  // tiers reward less / punish more.
  #applyBias(currentAffection, rawDelta) {
    if (!rawDelta) return 0;
    const tier = this.tierFor(currentAffection);
    const mult = rawDelta > 0 ? (tier.gainMultiplier ?? 1) : (tier.lossMultiplier ?? 1);
    return Math.round(rawDelta * mult);
  }

  // Whether this user is still inside the first-impression window.
  isFormingImpression(userRow) {
    const fi = this.config.firstImpression;
    if (!this.config.enabled || !fi?.enabled) return false;
    return !userRow.first_impression_done && userRow.interaction_count < fi.messageWindow;
  }

  // Apply an incremental change. The raw delta is first biased by the user's current
  // tier, then clamped to ±maxDeltaPerMessage, and the result to [min,max]. Returns the
  // actual applied delta (net change for this call).
  adjust(userId, rawDelta, reason) {
    if (!this.config.enabled) return 0;
    // Married users have their affection frozen at max — no chat/gift adjustment moves it (and
    // since this returns 0, the affection footer is naturally suppressed for them too).
    if (marriagesRepo.isMarried(userId)) return 0;
    const row = this.ensureUser(userId);
    const biased = this.#applyBias(row.affection, rawDelta);
    const capped = clamp(biased, -this.config.maxDeltaPerMessage, this.config.maxDeltaPerMessage);
    const next = clamp(row.affection + capped, this.config.min, this.config.max);
    const applied = next - row.affection;
    if (applied !== 0) {
      usersRepo.setAffection(userId, next);
      affectionLogRepo.add(userId, applied, reason);
      logger.debug(`Affection ${userId}: ${row.affection} -> ${next} (${reason})`);
    }
    return applied;
  }

  // Absolute set (used by the admin !set_affection command). Clamps to [min,max], persists,
  // and logs the change. Bypasses the per-message delta cap and tier bias on purpose. Returns
  // the value actually stored.
  set(userId, value, reason) {
    const row = this.ensureUser(userId);
    const next = clamp(value, this.config.min, this.config.max);
    const applied = next - row.affection;
    usersRepo.setAffection(userId, next);
    affectionLogRepo.add(userId, applied, reason ?? 'manual set');
    return next;
  }

  // Set a starting baseline during the first-impression window. Clamped to the configured
  // baseline range. Returns the applied delta relative to current value — or null when rejected:
  // the window already closed (a late/hallucinated tool call must not rewrite a long-standing
  // user's affection) or the user is married (frozen at max).
  setFirstImpression(userId, baseline, reason) {
    const fi = this.config.firstImpression;
    const row = this.ensureUser(userId);
    if (!this.isFormingImpression(row) || marriagesRepo.isMarried(userId)) return null;
    const value = clamp(baseline, fi.minBaseline, fi.maxBaseline);
    const applied = value - row.affection;
    usersRepo.setAffection(userId, value);
    affectionLogRepo.add(userId, applied, `first impression: ${reason}`);
    logger.debug(`First impression ${userId}: baseline ${value} (${reason})`);
    return applied;
  }

  // Close the first-impression window once the user has spoken enough times.
  maybeCloseImpressionWindow(userId) {
    const row = usersRepo.get(userId);
    if (!row) return;
    const fi = this.config.firstImpression;
    if (
      this.config.enabled &&
      fi?.enabled &&
      !row.first_impression_done &&
      row.interaction_count >= fi.messageWindow
    ) {
      usersRepo.markFirstImpressionDone(userId);
      logger.debug(`First-impression window closed for ${userId}.`);
    }
  }

  // Render the subtext footer, e.g. "-# [AFFECTION: -3]". Returns '' when no change or
  // feedback is disabled.
  renderFooter(netDelta) {
    if (!this.config.showFeedback || netDelta === 0) return '';
    const sign = netDelta > 0 ? '+' : '-';
    return this.config.feedbackFormat
      .replace('{sign}', sign)
      .replace('{delta}', String(Math.abs(netDelta)));
  }
}

export default AffectionService;
