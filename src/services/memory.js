// Rolling conversation memory + on-demand live history.
// Memory is GLOBAL: it stores only the exchanges the bot actually replied to, mixing all
// users and channels together, capped at rollingWindow exchanges. Messages the bot did NOT
// reply to are not stored — the bot pulls those on demand via the get_chat_history tool.
// - record() stores an exchange (user msg + bot reply) and trims the global window.
// - recent() loads the recent global slice fed back into Gemini each turn.
// - fetchLiveHistory() backs the get_chat_history tool (pulls from Discord directly).

import { memoryRepo } from '../db/repositories/memory.js';

export class MemoryService {
  constructor(config) {
    this.config = config.memory;
    this.persona = config.personaName; // active persona; scopes which memory is recalled
  }

  // Persist one exchange the bot replied to, tagged with the active persona. The user message
  // is stored with its author's name prefixed so mixed-user history stays attributable.
  record({ channelId, userId, username, userText, botText }) {
    if (userText) {
      const labelled = username ? `${username}: ${userText}` : userText;
      memoryRepo.add({ channelId, userId, role: 'user', content: labelled, persona: this.persona });
    }
    if (botText) memoryRepo.add({ channelId, userId, role: 'model', content: botText, persona: this.persona });
    // ~2 rows per remembered exchange (user + reply), bounded per persona.
    memoryRepo.prune(this.persona, this.config.rollingWindow * 2);
  }

  // Recent slice for the active persona (all users/channels) for context.
  recent() {
    return memoryRepo.recent(this.config.rollingWindow * 2, this.persona);
  }

  // Wipe the active persona's conversation memory (used by !forget). Returns rows removed.
  clearCurrentPersona() {
    return memoryRepo.clearForPersona(this.persona);
  }

  // Switch which persona future reads/writes are scoped to (used by !swap_persona).
  setPersona(name) {
    this.persona = name;
  }

  // Delete every remembered exchange tied to a user (used by memory_wipe). Returns rows removed.
  clearForUser(userId) {
    return memoryRepo.clearForUser(userId);
  }

  // Recent messages a specific user has sent (for the profile blurb).
  recentForUser(userId, limit = 15) {
    return memoryRepo.recentForUser(userId, limit);
  }

  // Live fetch from the channel for the get_chat_history tool. Returns simplified rows.
  // Rows with file attachments list them (filename/type/size) plus the messageId, so the bot can
  // follow up with read_attachment to actually read one.
  async fetchLiveHistory(channel, limit, beforeMessageId) {
    const cap = Math.min(limit ?? this.config.historyToolMaxFetch, this.config.historyToolMaxFetch);
    const options = { limit: cap };
    if (beforeMessageId) options.before = beforeMessageId;
    const fetched = await channel.messages.fetch(options);
    return [...fetched.values()]
      .reverse()
      .map((m) => {
        const row = {
          author: m.author?.tag ?? m.author?.username ?? 'unknown',
          authorId: m.author?.id ?? null,
          content: m.content,
          timestamp: new Date(m.createdTimestamp).toISOString(),
        };
        if (m.attachments?.size) {
          row.messageId = m.id;
          row.attachments = [...m.attachments.values()].map((a) => ({
            filename: a.name,
            contentType: a.contentType ?? null,
            size: a.size,
          }));
        }
        return row;
      });
  }
}

export default MemoryService;
