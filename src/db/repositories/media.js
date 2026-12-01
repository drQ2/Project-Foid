// saved_media table — gifs/memes the bot chose to keep, plus search and eviction.

import { getDb } from '../database.js';

export const mediaRepo = {
  add({ type, url, localPath, tags, note }) {
    const info = getDb()
      .prepare(
        `INSERT INTO saved_media (type, url, local_path, tags, note, uses, created_at)
         VALUES (?, ?, ?, ?, ?, 0, ?)`,
      )
      .run(type ?? null, url ?? null, localPath ?? null, tags ?? null, note ?? null, Date.now());
    return this.getById(info.lastInsertRowid);
  },

  getById(id) {
    return getDb().prepare('SELECT * FROM saved_media WHERE id = ?').get(id);
  },

  count() {
    return getDb().prepare('SELECT COUNT(*) AS n FROM saved_media').get().n;
  },

  // Simple LIKE search over tags and note. Ranked by use count then recency so the
  // bot tends to resurface its favourites.
  search(query, limit = 10) {
    const like = `%${query.toLowerCase()}%`;
    return getDb()
      .prepare(
        `SELECT * FROM saved_media
           WHERE LOWER(IFNULL(tags, '')) LIKE ?
              OR LOWER(IFNULL(note, '')) LIKE ?
           ORDER BY uses DESC, id DESC
           LIMIT ?`,
      )
      .all(like, like, limit);
  },

  incrementUses(id) {
    getDb().prepare('UPDATE saved_media SET uses = uses + 1 WHERE id = ?').run(id);
  },

  // Eviction target when the store is full: least-used, then oldest.
  oldestLeastUsed() {
    return getDb()
      .prepare('SELECT * FROM saved_media ORDER BY uses ASC, id ASC LIMIT 1')
      .get();
  },

  remove(id) {
    getDb().prepare('DELETE FROM saved_media WHERE id = ?').run(id);
  },
};

export default mediaRepo;
