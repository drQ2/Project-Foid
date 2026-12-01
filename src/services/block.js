// Blocklist: users the bot ignores entirely. Blocking is set manually (!block) or by the bot
// (block_user tool); both land here.

import { blockedRepo } from '../db/repositories/blocked.js';

export class BlockService {
  constructor(config) {
    this.config = config;
  }

  isBlocked(userId) {
    return Boolean(blockedRepo.get(userId));
  }

  block(userId, reason, by) {
    blockedRepo.block(userId, reason, by);
  }

  unblock(userId) {
    return blockedRepo.unblock(userId); // rows removed (0 if wasn't blocked)
  }
}

export default BlockService;
