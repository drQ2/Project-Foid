// Gathers media from the triggering message (and its replied-to message) and turns it
// into Gemini inline-data parts so the bot can actually SEE images, gifs, stickers,
// custom emojis and avatars — and READ file attachments (pdf, text/code, audio) as docParts.
// Images are capped by vision.maxImagesPerMessage; files by documents.maxPerMessage.

import { logger } from '../core/logger.js';
import { classifyAttachment, loadAttachment, attachmentResultToParts, formatBytes } from '../services/documents.js';

const IMAGE_MIMES = /^image\//;
const VIDEOISH = /\.(gif|mp4|webm|mov)(\?|$)/i;
// Hosts whose "gifs" are served as mp4 — for these we save the original page link so re-posts
// re-embed as a real animated gif rather than a soundless video file.
const isGifHost = (url) => /(?:tenor\.com|giphy\.com|\.gif(?:$|\?))/i.test(url ?? '');

async function fetchInline(url, { maxBytes, fallbackMime }) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (maxBytes && buf.byteLength > maxBytes) {
    throw new Error(`too large (${buf.byteLength} bytes)`);
  }
  const mimeType = res.headers.get('content-type')?.split(';')[0] || fallbackMime;
  return { inlineData: { mimeType, data: buf.toString('base64') } };
}

// Discord media proxy can hand back a downscaled copy of an image; used when the
// original is over the byte cap so we still get to "see" something.
function resizedProxy(url, width = 512) {
  try {
    const u = new URL(url);
    u.searchParams.set('width', String(width));
    u.searchParams.set('height', String(width));
    return u.toString();
  } catch {
    return null;
  }
}

export async function collectMediaParts({ message, config, includeAvatar = false }) {
  const vision = config.vision;
  const parts = [];
  const notes = [];
  // sharedParts = media the user actually shared this turn (attachments, embeds, stickers,
  // emojis) — i.e. everything EXCEPT the always-attached avatar. These are what's worth
  // carrying forward so follow-up questions still "see" them.
  const sharedParts = [];
  // Real source URLs of shared media, so the model can save the RIGHT url (it only sees inline
  // bytes otherwise, and will otherwise hallucinate a url).
  const sharedUrls = [];
  // Readable file attachments (pdf/text/audio) — kept separate from image parts so they never
  // enter the image-carry buffer or the editable-images set.
  const docParts = [];
  const visionOn = Boolean(vision?.enabled);

  let imageBudget = visionOn ? vision.maxImagesPerMessage ?? 4 : 0;
  let docBudget = config.documents?.enabled === false ? 0 : config.documents?.maxPerMessage ?? 4;
  const keep = (part, shared) => {
    parts.push(part);
    if (shared) sharedParts.push(part);
  };
  const addInline = async (url, { fallbackMime = 'image/png', allowResize = true, shared = true } = {}) => {
    if (imageBudget <= 0) return;
    try {
      keep(await fetchInline(url, { maxBytes: vision.maxImageBytes, fallbackMime }), shared);
      imageBudget -= 1;
    } catch (err) {
      // Over the size cap (or fetch failed) — try a downscaled proxy copy once.
      const proxied = allowResize ? resizedProxy(url) : null;
      if (proxied) {
        try {
          keep(await fetchInline(proxied, { maxBytes: vision.maxImageBytes, fallbackMime }), shared);
          imageBudget -= 1;
          return;
        } catch { /* fall through to note */ }
      }
      notes.push(`[couldn't load media: ${url} (${err.message})]`);
      logger.debug(`Media skipped (${url}): ${err.message}`);
    }
  };

  const collectFromMessage = async (msg, label) => {
    if (!msg) return;

    // Attachments: images directly (gifs/short video Gemini also accepts); everything else goes
    // through the document reader (pdf/text/code/audio become readable docParts).
    for (const att of msg.attachments.values()) {
      const isImage = IMAGE_MIMES.test(att.contentType ?? '') || VIDEOISH.test(att.url);
      if (isImage) {
        if (!visionOn) continue;
        sharedUrls.push(att.url);
        await addInline(att.url, { fallbackMime: att.contentType ?? 'image/png' });
        continue;
      }
      const kind = classifyAttachment(att);
      if (kind === 'image') continue; // odd video types vision didn't match — not readable as a doc
      if (docBudget <= 0) {
        notes.push(`[file "${att.name}" was attached but the per-message file cap is reached — read it later with read_attachment]`);
        continue;
      }
      if (kind === null) {
        notes.push(`[attached file "${att.name}" (${att.contentType ?? 'unknown type'}, ${formatBytes(att.size ?? 0)}) is a format you can't read]`);
        continue;
      }
      const result = await loadAttachment({ att, config });
      if (result.error) {
        notes.push(`[couldn't read attached file "${att.name}": ${result.error}]`);
        logger.debug(`Document skipped (${att.name}): ${result.error}`);
        continue;
      }
      docParts.push(...attachmentResultToParts(result));
      docBudget -= 1;
      if (label) notes.push(`[file "${att.name}" came from ${label}]`);
    }

    // Embeds: Tenor/Giphy GIFs and link-preview images live here, NOT in attachments.
    // Tenor gifs come through as `gifv` embeds with the animation in embed.video (an .mp4 proxy);
    // static image embeds use embed.image. We use the proxy/mp4 for VISION (so the bot can see it),
    // but for SAVING a gif we report the original page link — re-posting that makes Discord re-embed
    // it as an animated gif (and it survives the original message being deleted), instead of saving a
    // soundless .mp4. The proxy (media.discordapp.net) is preferred for vision since it's cached.
    for (const embed of msg.embeds) {
      let visionUrl = null;
      let saveUrl = null;
      let mime = 'image/gif';
      if (embed.video) {
        visionUrl = embed.video.proxyURL || embed.video.url;
        mime = 'video/mp4';
        // gifv / Tenor / Giphy: a gif is a gif — save the page link, not the mp4.
        saveUrl = embed.type === 'gifv' || isGifHost(embed.url) ? embed.url : visionUrl;
      } else if (embed.image) {
        visionUrl = embed.image.proxyURL || embed.image.url;
        saveUrl = embed.image.url || visionUrl;
        mime = 'image/png';
      } else if (['image', 'gifv', 'video'].includes(embed.type) && embed.thumbnail) {
        visionUrl = embed.thumbnail.proxyURL || embed.thumbnail.url;
        saveUrl = embed.url || embed.thumbnail.url || visionUrl;
      }
      if (visionUrl) {
        if (saveUrl) sharedUrls.push(saveUrl);
        await addInline(visionUrl, { fallbackMime: mime, allowResize: false });
      }
    }

    // Discord stickers attached to the message.
    if (vision?.understandStickers) {
      for (const st of msg.stickers.values()) {
        // format 1=png 2=apng 3=lottie(json, can't view) 4=gif
        if (st.format === 3) {
          notes.push(`[sticker "${st.name}" is an animated Lottie sticker]`);
          continue;
        }
        const ext = st.format === 4 ? 'gif' : 'png';
        await addInline(`https://media.discordapp.net/stickers/${st.id}.${ext}`, {
          fallbackMime: ext === 'gif' ? 'image/gif' : 'image/png',
          allowResize: false,
        });
      }
    }

    // Unknown custom emojis written in the text — let the bot see what they look like.
    if (vision?.understandCustomEmojis && msg.content) {
      const seen = new Set();
      for (const m of msg.content.matchAll(/<a?:(\w+):(\d+)>/g)) {
        const [, name, id] = m;
        if (seen.has(id)) continue;
        seen.add(id);
        const animated = m[0].startsWith('<a');
        await addInline(`https://cdn.discordapp.com/emojis/${id}.${animated ? 'gif' : 'png'}`, {
          fallbackMime: animated ? 'image/gif' : 'image/png',
          allowResize: false,
        });
      }
    }

    if (label && (msg.attachments.size || msg.stickers.size || msg.embeds.length)) {
      notes.push(`[the above media came from ${label}]`);
    }
  };

  // Current message first, then the replied-to message for context.
  await collectFromMessage(message, null);

  if (message.reference?.messageId) {
    try {
      const replied = await message.channel.messages.fetch(message.reference.messageId);
      if (replied) {
        if (replied.content) notes.push(`[replying to ${replied.author?.username}: "${replied.content.slice(0, 200)}"]`);
        await collectFromMessage(replied, 'the replied-to message');
      }
    } catch { /* replied message unavailable */ }
  }

  // Author avatar — ONLY while forming a first impression (passed in as includeAvatar). The rest
  // of the time the bot can pull a pfp on demand with fetch_pfp, so we don't spam every turn.
  if (vision?.viewProfilePictures && includeAvatar && imageBudget > 0) {
    try {
      const avatarUrl = message.author.displayAvatarURL({ extension: 'png', size: 256 });
      await addInline(avatarUrl, { fallbackMime: 'image/png', allowResize: false, shared: false });
      notes.push(`[the last image is ${message.author.username}'s profile picture]`);
    } catch { /* ignore */ }
  }

  // Tell the model the REAL urls of anything the user shared, so save_media uses the right one
  // (it only sees inline bytes otherwise and will hallucinate a url).
  if (sharedUrls.length) {
    notes.push(`[exact url(s) of the media the user just shared — use these verbatim if saving: ${sharedUrls.join(' , ')}]`);
  }

  return { parts, notes, sharedParts, docParts };
}

export default collectMediaParts;
