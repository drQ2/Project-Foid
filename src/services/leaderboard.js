// LeaderboardService — ranks users by interaction count. Caches the top-N in bot_state so the
// context builder can cheaply inject a "server standing" rank line for the most active users.
// Refreshed on !leaderboard and on a background interval.

import { usersRepo } from '../db/repositories/users.js';
import { botStateRepo } from '../db/repositories/botState.js';

const KEY_INTERACTIONS = 'lb_interactions_topN';

export class LeaderboardService {
  constructor(config) {
    this.config = config;
    // standingTopN = how many top users get a context-standing line (topN medals live on the embed).
    this.standingTopN = config.leaderboard?.standingTopN ?? 10;
  }

  // [{ user_id, affection, interaction_count }] — most interactions first.
  interactionList(limit = 100) {
    return usersRepo.leaderboard(limit);
  }

  // Recompute + persist the standing list (top `standingTopN`).
  refresh() {
    const inter = this.interactionList(this.standingTopN).map((r, i) => ({ userId: r.user_id, rank: i + 1 }));
    botStateRepo.set(KEY_INTERACTIONS, JSON.stringify(inter));
  }

  #cached(key) {
    try {
      return JSON.parse(botStateRepo.get(key) ?? '[]');
    } catch {
      return [];
    }
  }

  interactionRankOf(userId) {
    return this.#cached(KEY_INTERACTIONS).find((e) => e.userId === userId)?.rank ?? null;
  }
}

export default LeaderboardService;
