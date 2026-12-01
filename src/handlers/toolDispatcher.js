// Executes the Gemini tool calls and feeds results back to the model. Created fresh per
// message. Side effects the model triggers (generated images, stickers, affection
// changes, re-posted media) are accumulated in the `outbox` for the pipeline to apply.

import { existsSync } from 'node:fs';

import { AttachmentBuilder } from 'discord.js';

import { generateImage } from '../gemini/image.js';
import { describeImage } from '../gemini/vision.js';
import { webSearch } from '../gemini/websearch.js';
import { buildCustomEmbed } from '../gemini/embeds.js';
import { logger } from '../core/logger.js';
import { ModerationRunner } from '../moderation/runner.js';
import { resolveChannel } from '../moderation/actions.js';
import { classifyAttachment, loadAttachment, formatBytes } from '../services/documents.js';
import { SKILL_TOOL_NAMES } from '../services/skills.js';

const MEDIA_EXT = /\.(gif|mp4|webm|mov|png|jpe?g|webp)$/i;

export class ToolDispatcher {
  constructor({ config, message, services, editableImages, pendingImages, moderation = null, skillsAuthorized = false }) {
    this.config = config;
    this.message = message;
    this.services = services; // { affection, memory, media, emoji, artifacts, mediaContext }
    this.editableImages = editableImages ?? []; // input images available for image editing
    this.pendingImages = pendingImages ?? []; // unviewed visuals for view_images (DeepSeek eyes)
    this.viewedImagesResult = null; // cached view_images result — each visual is described once
    this.moderation = moderation; // ModerationRunner | null — set only for authorized admins
    this.skillsAuthorized = skillsAuthorized; // skill create/remove is admin-only

    this.outbox = {
      files: [],         // AttachmentBuilder[]
      stickerIds: [],    // string[]
      mediaUrls: [],     // urls to append to the message so Discord embeds them
      embeds: [],        // EmbedBuilder[] from the send_embed tool (posted to the current channel)
    };
    this.affectionNetDelta = 0;   // summed applied affection change this turn
    this.searchedMedia = [];      // saved-media items surfaced via search (for use-counting)
    this.injectedImageParts = []; // images fetched by tools (e.g. fetch_pfp) to show the model
    this.injectedDocParts = [];   // file parts fetched by read_attachment for the model to read
  }

  // Wrap a plain result object as a Gemini functionResponse part.
  #respond(name, response) {
    return { functionResponse: { name, response } };
  }

  // send_embed: build a rich embed from the model's args. By default it's queued on the outbox and
  // posted to the CURRENT channel with the reply; a moderation-authorized admin may instead target
  // another channel (channelId/channelName), which posts there immediately.
  async #sendEmbed(args) {
    const { embed, error } = buildCustomEmbed(args);
    if (error) return { error };

    if (args.channelId || args.channelName) {
      if (!this.moderation?.authorized || !this.message.guild) {
        // Non-admins can't post to arbitrary channels — fall back to the current channel.
        this.outbox.embeds.push(embed);
        return { success: true, posted: 'embed', note: 'cross-channel posting is admin-only; sent here instead' };
      }
      const channel = resolveChannel(this.message.guild, { channelId: args.channelId, channelName: args.channelName });
      if (!channel?.send) return { error: 'target channel not found or cannot receive messages' };
      try {
        await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
        return { success: true, posted: 'embed', channel: channel.name };
      } catch (err) {
        return { error: `couldn't post embed to ${channel.name}: ${err.message}` };
      }
    }

    this.outbox.embeds.push(embed);
    return { success: true, posted: 'embed', note: 'the embed will be sent in this channel' };
  }

  async dispatch(call) {
    const { name, args = {} } = call;
    try {
      // Agentic moderation tools are handled by the ModerationRunner (admin-gated). They are only
      // declared to the model for authorized admins, but we hard-gate here too: if a moderation tool
      // is somehow called without a runner attached, refuse rather than fall through.
      if (ModerationRunner.handles(name)) {
        if (!this.moderation) {
          return this.#respond(name, { error: 'moderation tools are not available for this user' });
        }
        return this.#respond(name, await this.moderation.handle(call));
      }
      // Skill tools (admin-gated inside handleTool as well — declarations alone are not a gate).
      if (SKILL_TOOL_NAMES.has(name)) {
        const result = this.services.skills
          ? await this.services.skills.handleTool(call, this.skillsAuthorized)
          : { error: 'the skill system is disabled' };
        return this.#respond(name, result);
      }
      switch (name) {
        case 'send_embed':
          return this.#respond(name, await this.#sendEmbed(args));
        case 'web_search':
          return this.#respond(name, await webSearch({ config: this.config, query: args.query, userId: this.message.author.id }));
        case 'get_chat_history':
          return this.#respond(name, await this.#getChatHistory(args));
        case 'read_attachment':
          return this.#respond(name, await this.#readAttachment(args));
        case 'save_media':
          return this.#respond(name, await this.services.media.save(args));
        case 'search_saved_media':
          return this.#respond(name, this.#searchMedia(args));
        case 'post_saved_media':
          return this.#respond(name, this.#postSavedMedia(args));
        case 'generate_image':
          return this.#respond(name, await this.#generateImage(args));
        case 'adjust_affection':
          return this.#respond(name, this.#adjustAffection(args));
        case 'set_first_impression':
          return this.#respond(name, this.#setFirstImpression(args));
        case 'fetch_pfp':
          return this.#respond(name, await this.#fetchPfp(args));
        case 'join_vc':
          return this.#respond(name, await this.#joinVc(args));
        case 'leave_vc':
          return this.#respond(name, this.#leaveVc());
        case 'switch_mood':
          return this.#respond(name, this.#switchMood(args));
        case 'block_user':
          return this.#respond(name, await this.#blockUser(args));
        case 'unblock_user':
          return this.#respond(name, await this.#unblockUser(args));
        case 'remember_about_user':
          return this.#respond(name, this.#rememberAboutUser(args));
        case 'react_to_message':
          return this.#respond(name, await this.#reactToMessage(args));
        case 'send_sticker':
          return this.#respond(name, this.#sendSticker(args));
        case 'view_images':
          return this.#respond(name, await this.#viewImages());
        default:
          logger.warn(`Unknown tool call: ${name}`);
          return this.#respond(name, { error: `unknown tool: ${name}` });
      }
    } catch (err) {
      logger.error(`Tool "${name}" threw:`, err.message);
      return this.#respond(name, { error: `tool failed: ${err.message}` });
    }
  }

  async #getChatHistory({ limit, beforeMessageId, channelId, channelName }) {
    // Default to the current channel; resolve a different one when asked (and we're in a guild).
    let channel = this.message.channel;
    if ((channelId || channelName) && this.message.guild) {
      const resolved = resolveChannel(this.message.guild, { channelId, channelName });
      if (!resolved) return { error: 'channel not found' };
      channel = resolved;
    }
    if (typeof channel?.messages?.fetch !== 'function') {
      return { error: 'that channel has no readable message history' };
    }
    const rows = await this.services.memory.fetchLiveHistory(channel, limit, beforeMessageId);
    return { messages: rows, channel: channel.name ?? 'this channel' };
  }

  // read_attachment: find file attachment(s) in this channel (by messageId, filename search, or
  // just "the latest file") and load them so the model can read the contents. Text files come back
  // directly in the tool response; pdf/audio are injected as native parts on the next turn (in
  // DeepSeek mode loadAttachment already returns a Gemini-extracted text version instead).
  async #readAttachment({ messageId, filename, channelId, channelName }) {
    const docs = this.config.documents ?? {};
    if (docs.enabled === false) return { success: false, error: 'file reading is turned off' };

    // Default to the current channel; resolve a different one when asked (and we're in a guild).
    let channel = this.message.channel;
    if ((channelId || channelName) && this.message.guild) {
      const resolved = resolveChannel(this.message.guild, { channelId, channelName });
      if (!resolved) return { success: false, error: 'channel not found' };
      channel = resolved;
    }
    if (typeof channel?.messages?.fetch !== 'function') {
      return { success: false, error: 'that channel has no readable messages' };
    }

    // Collect candidate attachments, newest first.
    let candidates = [];
    try {
      if (messageId) {
        const msg = await channel.messages.fetch(messageId);
        candidates = [...msg.attachments.values()];
      } else {
        const fetched = await channel.messages.fetch({ limit: docs.historySearchLimit ?? 50 });
        for (const msg of fetched.values()) {
          // fetch() returns newest→oldest already
          candidates.push(...msg.attachments.values());
        }
      }
    } catch (err) {
      return { success: false, error: `couldn't fetch messages (${err.message})` };
    }
    if (filename) {
      const q = filename.toLowerCase();
      candidates = candidates.filter((a) => (a.name ?? '').toLowerCase().includes(q));
    }
    // Only readable kinds; without a filename/messageId, "the latest file" means the newest readable one.
    const readable = candidates.filter((a) => ['pdf', 'text', 'audio'].includes(classifyAttachment(a)));
    if (!readable.length) {
      return {
        success: false,
        error: filename
          ? `no readable file matching "${filename}" found in the last ${docs.historySearchLimit ?? 50} messages`
          : 'no readable file found there',
      };
    }

    const max = docs.maxPerMessage ?? 4;
    const files = [];
    for (const att of readable.slice(0, max)) {
      const result = await loadAttachment({ att, config: this.config });
      if (result.error) {
        files.push({ name: result.name, error: result.error });
      } else if (result.text != null) {
        files.push({
          name: result.name,
          type: result.kind,
          ...(result.truncated ? { note: 'truncated — the file was longer' } : {}),
          content: result.text,
        });
      } else {
        // Native pdf/audio part — inject it so the model can read it on the next turn.
        this.injectedDocParts.push(
          { text: `[file "${result.name}" (${result.kind}, ${formatBytes(att.size ?? 0)}) follows — read it directly:]` },
          result.part,
        );
        files.push({ name: result.name, type: result.kind, note: 'attached below — you can read it now' });
      }
    }
    const skipped = readable.length - Math.min(readable.length, max);
    return { success: true, files, ...(skipped ? { note: `${skipped} more matching file(s) not read (cap ${max})` } : {}) };
  }

  #searchMedia({ query }) {
    const matches = this.services.media.search(query ?? '');
    this.searchedMedia.push(...matches);
    return {
      matches: matches.map((m) => ({ id: m.id, type: m.type, url: m.url, note: m.note, tags: m.tags })),
      hint: 'To re-post one, include its url in your reply text and Discord will embed it.',
    };
  }

  // Actually post a saved gif/meme: attach the local file when it's real media, otherwise
  // include the saved url so Discord embeds it.
  #postSavedMedia({ query }) {
    const matches = this.services.media.search(query ?? '');
    if (!matches.length) {
      return { success: false, error: 'you have no saved media that matches (your archive is empty or nothing fits)' };
    }
    const item = matches[0];
    const localOk = item.localPath && existsSync(item.localPath) && MEDIA_EXT.test(item.localPath);
    if (localOk) {
      this.outbox.files.push(new AttachmentBuilder(item.localPath));
    } else if (item.url) {
      this.outbox.mediaUrls.push(item.url);
    } else {
      return { success: false, error: 'that saved item has no usable file or url' };
    }
    this.services.media.use(item.id); // bump use count
    return { success: true, posted: item.note || item.type || 'saved media', source: localOk ? 'file' : 'url' };
  }

  async #generateImage({ prompt, aspectRatio, editSharedImage }) {
    const images = editSharedImage ? this.editableImages : [];
    if (editSharedImage && !images.length) {
      return { success: false, error: 'no image available to edit — there is nothing shared to work from' };
    }

    const result = await generateImage({ config: this.config, prompt, aspectRatio, images });
    if (result.error) return { success: false, error: result.error };

    const ext = (result.mimeType.split('/')[1] ?? 'png').replace('jpeg', 'jpg');
    this.outbox.files.push(new AttachmentBuilder(result.buffer, { name: `generated.${ext}` }));
    // Remember our own output so a follow-up "edit it again" transforms THIS result, not the
    // original source image.
    this.services.mediaContext?.push(this.message.channel.id, [
      { inlineData: { mimeType: result.mimeType, data: result.buffer.toString('base64') } },
    ]);
    return {
      success: true,
      note: `${images.length ? 'Edited' : 'Generated'} image attached to your reply.`,
    };
  }

  #adjustAffection({ userId, delta, reason }) {
    const target = userId || this.message.author.id;
    const applied = this.services.affection.adjust(target, Number(delta) || 0, reason ?? '');
    this.affectionNetDelta += applied;
    return { applied, message: applied === 0 ? 'no change (clamped)' : 'affection updated' };
  }

  #setFirstImpression({ userId, baseline, reason }) {
    const target = userId || this.message.author.id;
    const applied = this.services.affection.setFirstImpression(
      target,
      Number(baseline) || 0,
      reason ?? '',
    );
    if (applied === null) {
      return { success: false, error: 'the first-impression window for this user is closed' };
    }
    this.affectionNetDelta += applied;
    return { applied, message: 'first impression set' };
  }

  async #fetchPfp({ userId, username }) {
    const user = await this.#resolveUser({ userId, username });
    if (!user) return { success: false, error: 'could not find that user in this server' };
    if (user.id === this.message.client.user.id) {
      return { success: false, error: "that's my own pfp" };
    }
    let part;
    try {
      part = await this.#avatarPart(user);
    } catch (err) {
      return { success: false, error: `couldn't load their pfp (${err.message})` };
    }
    // Make it visible to the model this turn, and the primary image for any edit.
    this.injectedImageParts.push(part);
    this.editableImages = [part, ...this.editableImages].slice(0, 3);
    return {
      success: true,
      user: user.username,
      userId: user.id,
      note: "fetched their profile picture — it's now visible to you and editable with generate_image (editSharedImage=true)",
    };
  }

  async #joinVc({ userId, username }) {
    const guild = this.message.guild;
    if (!guild) return { success: false, error: 'not in a server' };
    let member = null;
    if (!userId && !username) {
      member = this.message.member;
    } else {
      const user = await this.#resolveUser({ userId, username });
      if (user) member = await guild.members.fetch(user.id).catch(() => null);
    }
    if (!member) return { success: false, error: 'could not find that user' };
    const res = await this.services.voice.joinForMember(member);
    return res.ok ? { success: true, note: `joined voice channel "${res.channel}"` } : { success: false, error: res.error };
  }

  #leaveVc() {
    if (!this.message.guild) return { success: false, error: 'not in a server' };
    const left = this.services.voice.leave(this.message.guild.id);
    return { success: left, note: left ? 'left the voice channel' : 'i was not in a voice channel' };
  }

  #switchMood({ mood, reason }) {
    if (!this.services.moods) return { success: false, error: 'mood system is off' };
    return this.services.moods.requestSwitch(mood, reason);
  }

  async #blockUser({ userId, username, reason }) {
    const user = await this.#resolveUser({ userId, username });
    if (!user) return { success: false, error: 'could not find that user' };
    if (user.id === this.message.client.user.id) return { success: false, error: "can't block myself" };
    if ((this.config.discord.adminIds ?? []).includes(user.id)) {
      return { success: false, error: "can't block an admin" };
    }
    this.services.block.block(user.id, reason ?? '', 'bot');
    return { success: true, user: user.username, note: 'blocked — they will be ignored from now on' };
  }

  async #unblockUser({ userId, username, reason }) {
    const user = await this.#resolveUser({ userId, username });
    if (!user) return { success: false, error: 'could not find that user' };
    const removed = this.services.block.unblock(user.id);
    return { success: true, user: user.username, wasBlocked: removed > 0, note: removed ? 'unblocked' : "they weren't blocked" };
  }

  async #resolveUser({ userId, username }) {
    const guild = this.message.guild;
    if (userId) {
      try {
        return (await guild.members.fetch(userId)).user;
      } catch {
        try {
          return await this.message.client.users.fetch(userId);
        } catch { /* fall through */ }
      }
    }
    if (username) {
      const q = username.toLowerCase().replace(/^@/, '');
      const match = (m) => m.displayName?.toLowerCase() === q || m.user?.username?.toLowerCase() === q;
      let member = guild.members.cache.find(match);
      if (!member) {
        try {
          const found = await guild.members.fetch({ query: username.replace(/^@/, ''), limit: 5 });
          member = found.find(match) ?? found.first();
        } catch { /* ignore */ }
      }
      if (member) return member.user;
    }
    return null;
  }

  async #avatarPart(user) {
    const url = user.displayAvatarURL({ extension: 'png', size: 256 });
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    return { inlineData: { mimeType: 'image/png', data: buf.toString('base64') } };
  }

  #rememberAboutUser({ userId, info, category }) {
    const target = userId || this.message.author.id;
    return this.services.artifacts.remember(target, info, category);
  }

  async #reactToMessage({ emoji, messageId }) {
    let target = this.message;
    if (messageId && messageId !== this.message.id) {
      try {
        target = await this.message.channel.messages.fetch(messageId);
      } catch {
        return { success: false, error: 'could not find that message' };
      }
    }
    const resolved = this.#resolveEmoji(emoji);
    if (!resolved) return { success: false, error: 'invalid or unknown emoji' };
    try {
      await target.react(resolved);
      return { success: true };
    } catch (err) {
      return { success: false, error: `couldn't react (${err.message})` };
    }
  }

  // Accepts a unicode emoji, a custom-emoji tag <:name:id>, or a :name: / name referring to a
  // server emoji. Returns something discord.js's message.react() understands, or null.
  #resolveEmoji(input) {
    const s = String(input ?? '').trim();
    if (!s) return null;
    if (/<a?:\w+:\d+>/.test(s)) return s; // custom emoji tag works as-is
    const named = s.match(/^:?(\w+):?$/);
    if (named && this.message.guild) {
      const e = this.message.guild.emojis.cache.find(
        (em) => em.name?.toLowerCase() === named[1].toLowerCase(),
      );
      if (e) return e;
    }
    return s; // assume a unicode emoji
  }

  // view_images: DeepSeek-mode "eyes". The pipeline holds back this turn's visuals instead of
  // auto-describing them; this describes each one via Gemini only when the model chooses to look.
  async #viewImages() {
    if (!this.pendingImages.length) {
      return { success: false, error: 'there are no images/gifs/stickers here to look at right now' };
    }
    if (this.viewedImagesResult) return this.viewedImagesResult;
    const images = await Promise.all(
      this.pendingImages.map(async (part, i) => ({
        image: i + 1,
        description: await describeImage({ config: this.config, image: part }),
      })),
    );
    this.viewedImagesResult = { success: true, count: images.length, images };
    return this.viewedImagesResult;
  }

  #sendSticker({ stickerId }) {
    const sticker = this.services.emoji.resolveSticker(this.message.guild, stickerId);
    if (!sticker) return { success: false, error: 'sticker not found in this server' };
    if (sticker.available === false) {
      return {
        success: false,
        error: `sticker "${sticker.name}" exists but is not usable (disabled by the server's boost level) — pick a different one`,
      };
    }
    if (this.outbox.stickerIds.includes(stickerId)) return { success: true, note: 'already queued' };
    this.outbox.stickerIds.push(stickerId);
    return { success: true, note: `sticker "${sticker.name}" will be sent` };
  }
}

export default ToolDispatcher;
