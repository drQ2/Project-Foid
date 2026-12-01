// Save / search the bot's media memory. Downloads files into data/media when
// media.allowDownload, otherwise stores the URL only. Enforces maxSavedItems by
// evicting the least-used/oldest item.

import { writeFile, rm } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { randomUUID } from 'node:crypto';

import { mediaRepo } from '../db/repositories/media.js';
import { logger } from '../core/logger.js';

export class MediaService {
  constructor(config) {
    this.config = config.media;
    this.mediaDir = config.paths.mediaDir;
  }

  async save({ url, type, tags, note }) {
    if (!url) return { error: 'no url provided' };

    // Make room if the store is full.
    while (mediaRepo.count() >= this.config.maxSavedItems) {
      const victim = mediaRepo.oldestLeastUsed();
      if (!victim) break;
      mediaRepo.remove(victim.id);
      // Delete the downloaded file too, or data/media grows past the cap forever.
      if (victim.local_path) rm(victim.local_path, { force: true }).catch(() => {});
      logger.debug(`Evicted saved media #${victim.id} to stay under cap.`);
    }

    let localPath = null;
    if (this.config.allowDownload) {
      try {
        localPath = await this.#download(url);
      } catch (err) {
        logger.warn(`Could not download media (${url}): ${err.message}. Storing URL only.`);
      }
    }

    const tagStr = Array.isArray(tags) ? tags.join(',').toLowerCase() : (tags ?? null);
    const row = mediaRepo.add({ type, url, localPath, tags: tagStr, note });
    return { id: row.id, type: row.type, saved: true, downloaded: Boolean(localPath) };
  }

  search(query) {
    const rows = mediaRepo.search(query);
    return rows.map((r) => ({
      id: r.id,
      type: r.type,
      url: r.url,
      localPath: r.local_path,
      tags: r.tags,
      note: r.note,
    }));
  }

  // Mark a saved item as used (called when the bot re-posts it) and return its source.
  use(id) {
    const row = mediaRepo.getById(id);
    if (!row) return null;
    mediaRepo.incrementUses(id);
    return { url: row.url, localPath: row.local_path, type: row.type };
  }

  async #download(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    // Only keep actual media. Tenor/Giphy "page" links return HTML — downloading that gives a
    // useless file. In that case we throw so save() falls back to storing the URL only (which
    // Discord can still embed when re-posted).
    const ctype = (res.headers.get('content-type') || '').split(';')[0].toLowerCase();
    if (!/^image\/|^video\//.test(ctype)) {
      throw new Error(`not direct media (content-type: ${ctype || 'unknown'})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    let ext = extname(new URL(url).pathname);
    if (!ext || ext.length > 5) ext = `.${(ctype.split('/')[1] || 'bin').replace('jpeg', 'jpg')}`;
    const filename = `${Date.now()}-${randomUUID().slice(0, 8)}${ext}`;
    const dest = join(this.mediaDir, filename);
    await writeFile(dest, buf);
    return dest;
  }
}

export default MediaService;
