// Main chat pipeline. Thin orchestration only — real logic lives in services/. Built as
// a factory so the wired-up dependencies (config, services, system text, tool decls) are
// captured once at boot.

import { usersRepo } from '../db/repositories/users.js';
import { mediaRepo } from '../db/repositories/media.js';
import { marriagesRepo } from '../db/repositories/marriages.js';
import { logger } from '../core/logger.js';
import { buildSystemInstruction, buildContents } from '../gemini/contextBuilder.js';
import { scrubAnnotations } from '../gemini/generate.js';
import { collectMediaParts } from './mediaCollector.js';
import { ToolDispatcher } from './toolDispatcher.js';
import { runToolLoop } from './toolLoop.js';
import { routeCommand } from './commands/index.js';
import { buildModerationTools } from '../moderation/tools.js';
import { buildSkillTools } from '../services/skills.js';
import { ModerationRunner } from '../moderation/runner.js';
import { isModerationAuthorized } from '../moderation/guard.js';
import { finalizeModeration } from '../moderation/confirm.js';

const MAX_TOOL_ITERATIONS = 5;
const DISCORD_LIMIT = 2000;
const FALLBACK_REPLY = 'ugh, my brain glitched. say that again?';

// Final pass over the assembled reply: the shared persona-leak scrub (generate.js), plus leftover
// empty "-#" subtext markers — we render the ONE authoritative affection footer ourselves.
export function stripModelFooter(text) {
  return scrubAnnotations(text).replace(/^\s*-#\s*$/gim, '').replace(/\n{3,}/g, '\n\n').trim();
}

// Split text into <=2000-char chunks, preferring to break on newlines.
export function splitMessage(text, limit = DISCORD_LIMIT) {
  if (text.length <= limit) return text ? [text] : [];
  const chunks = [];
  let buf = '';
  for (const line of text.split('\n')) {
    if (line.length > limit) {
      // Pathologically long single line — hard-split it.
      if (buf) { chunks.push(buf); buf = ''; }
      for (let i = 0; i < line.length; i += limit) chunks.push(line.slice(i, i + limit));
      continue;
    }
    if (buf && (buf + '\n' + line).length > limit) {
      chunks.push(buf);
      buf = line;
    } else {
      buf = buf ? `${buf}\n${line}` : line;
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}

// Trim a contents array for logging: replace inline media base64 with a short placeholder so trace
// logs stay readable instead of dumping megabytes of image/audio bytes into the terminal.
function redactForLog(contents) {
  return (contents ?? []).map((c) => ({
    role: c.role,
    parts: (c.parts ?? []).map((p) =>
      p.inlineData
        ? { inlineData: { mimeType: p.inlineData.mimeType, data: `<${p.inlineData.data?.length ?? 0} base64 chars>` } }
        : p,
    ),
  }));
}

export function createMessageHandler({ config, client, services, systemInstructionsText, toolDeclarations }) {
  const botId = () => client.user.id;
  // Agentic moderation tool declarations. Only appended to the model's toolset for an authorized
  // admin when the moderation module is enabled — see the per-message gate below. (Config-gated so
  // disabled subsystems like the scheduler don't offer their tools.)
  const moderationTools = buildModerationTools(config);
  const skillTools = buildSkillTools();

  function shouldRespond(message) {
    const r = config.behavior.respondTo;
    if (!message.guild) return r.dms; // DM
    if (r.mentions && message.mentions.has(client.user)) return true;
    if (r.replies && message.mentions.repliedUser?.id === botId()) return true;
    if (r.keywords?.length) {
      const lc = message.content.toLowerCase();
      if (r.keywords.some((k) => k && lc.includes(String(k).toLowerCase()))) return true;
    }
    if (r.randomReplyChance > 0 && Math.random() < r.randomReplyChance) return true;
    return false;
  }

  return async function onMessage(message) {
    try {
      const r = config.behavior.respondTo;

      // 1. Hard gates.
      if (message.author.id === botId()) return;
      if (message.author.bot && r.ignoreBots) return;
      if (message.guild && message.guild.id !== config.discord.guildId) return;
      if (!message.guild && !r.dms) return;
      if (
        message.guild &&
        r.allowedChannels?.length &&
        !r.allowedChannels.includes(message.channel.id)
      ) {
        return;
      }

      // 1b. Blocked users are ignored entirely (no chat, no commands). Regular messages can't have
      // an invisible reply, so just stay silent here. (Slash/button interactions DO get a private
      // "You're blocked." — see interactionCreate.)
      if (services.block.isBlocked(message.author.id)) return;

      // 2. Commands take priority over chat.
      if (await routeCommand({ message, config, services })) return;

      // 3. Respond decision.
      if (!shouldRespond(message)) return;

      // 4. Resolve target user (author), seed/increment their row.
      const target = message.author;
      services.affection.ensureUser(target.id);
      usersRepo.incrementInteractions(target.id);
      const userRow = usersRepo.get(target.id);

      // 5. Build the system instruction (mechanics + persona/character + emoji/sticker list).
      const { tier, text: personaText } = services.personality.load(userRow.affection);
      const emojiContext = services.emoji.buildContext(message.guild);

      const forming = services.affection.isFormingImpression(userRow);
      const firstImpressionNote = forming
        ? `This is a NEW person you are still sizing up (message ${userRow.interaction_count} of ` +
          `${config.affection.firstImpression.messageWindow}). Judge them by these opening messages ` +
          `and use set_first_impression to set their starting affection. user id: ${target.id}.`
        : null;

      // Moderation gate: the agentic admin toolset is offered ONLY when the module is enabled AND
      // this requester is authorized (in adminIds, or — if allowDiscordAdmins — a Discord admin) AND
      // we're in the guild (not a DM). Both the toolset and a behavioral note are gated on this.
      const modAuthorized =
        !!config.moderation?.enabled &&
        !!message.guild &&
        isModerationAuthorized({ config, authorId: target.id, member: message.member });
      const moderationNote = modAuthorized
        ? 'This user is a SERVER ADMIN and your full moderation toolset is available this turn. You can ' +
          'do essentially anything your Discord permissions allow: rename the SERVER itself and set its ' +
          'icon, ban/kick/timeout members, create/edit/delete channels (and move/reorder them), ' +
          'create/edit/delete roles and reorder them, edit role & channel permissions, assign/remove ' +
          'roles (single or server-wide), bulk-rename everyone, move/mute/disconnect members in voice, ' +
          'create invites/threads, manage custom emojis, pin messages, post to channels and DM people ' +
          '(text, rich embeds, and/or attached images/gifs), and SCHEDULE messages to fire later. ' +
          'Carry out the FULL request — break it into the necessary tool calls and chain them, using ids ' +
          'returned by create_channel/create_role in later steps; use list_members/list_roles/list_channels ' +
          'to resolve names to ids. Do NOT claim you lack a capability without checking your tools first. ' +
          'You CANNOT act on the server owner, other bot admins, or yourself. Destructive or server-wide ' +
          'actions (deleting channels/roles/emojis, role or nickname changes across everyone, large ' +
          'purges) are queued and pause for the admin to confirm — tell the user when that will happen. ' +
          'Stay in character, but DO the work — never refuse an admin\'s moderation request over mood or affection. ' +
          `The current time is ${new Date().toISOString()} (use it to compute absolute schedule times like "3am" for schedule_message).`
        : null;

      // Marriage status replaces the affection-tier framing; the current mood colors the vibe.
      const married = marriagesRepo.isMarried(target.id);

      const systemInstruction = buildSystemInstruction({
        systemInstructionsText,
        personaText,
        affection: userRow.affection,
        affectionMax: config.affection.max,
        tierName: tier.name,
        userNotesBlock: services.artifacts.buildContextBlock(target.id),
        emojiContext,
        firstImpressionNote,
        targetUser: { id: target.id, label: target.username },
        moodPrompt: services.moods?.currentPrompt() ?? null,
        married,
        interactionRank: services.leaderboard?.interactionRankOf(target.id) ?? null,
        moderationNote,
      });

      // 6. Collect media + files + assemble the current message's parts.
      // Only auto-attach the author's avatar while forming a first impression; otherwise the bot
      // fetches a pfp on demand via fetch_pfp. File attachments (pdf/text/audio) come back as
      // docParts, ready to read.
      const { parts: mediaParts, notes, sharedParts, docParts } = await collectMediaParts({ message, config, includeAvatar: forming });
      const header = `${target.username} (id: ${target.id}) says:`;
      // List other users mentioned in the message so the bot can act on them (e.g. fetch their
      // pfp) — "edit John's pfp" needs John's id.
      const mentioned = [...message.mentions.users.values()].filter((u) => u.id !== botId() && !u.bot);
      const mentionNote = mentioned.length
        ? `\n[users mentioned: ${mentioned.map((u) => `${u.username} (id: ${u.id})`).join(', ')}]`
        : '';
      const noteBlock = (notes.length ? `\n${notes.join('\n')}` : '') + mentionNote;
      const currentParts = [{ text: `${header} ${message.content || '(no text)'}${noteBlock}` }];

      // If this message brought no NEW shared media, recently-shared images from this channel are
      // still relevant so follow-up questions ("why does he look like that?") can have the visual.
      let carried = [];
      if (!sharedParts.length) carried = services.mediaContext.recent(message.channel.id);

      // "Eyes as a tool": with DeepSeek driving, visuals are NOT attached (and auto-described by
      // Gemini) every turn. They're held back as pendingImages for the view_images tool, and the
      // model is just told they exist — it chooses when looking is worth it.
      const eyesMode = Boolean(config.deepseek?.enabled && config.vision?.enabled);
      const isVisual = (p) => p?.inlineData && /^(image|video)\//.test(p.inlineData.mimeType ?? '');
      const pendingImages = [];
      if (eyesMode) {
        pendingImages.push(...carried.filter(isVisual), ...mediaParts.filter(isVisual));
        if (carried.filter(isVisual).length) {
          currentParts.push({
            text: `[${carried.filter(isVisual).length} visual(s) shared earlier in this conversation are still viewable with view_images]`,
          });
        }
        const fresh = mediaParts.filter(isVisual).length;
        if (fresh) {
          currentParts.push({
            text: `[this message carries ${fresh} visual(s) (image/gif/sticker/emoji) you have NOT seen — call view_images only if what they show matters for your reply]`,
          });
        }
        currentParts.push(...mediaParts.filter((p) => !isVisual(p)));
      } else {
        if (carried.length) {
          currentParts.push({ text: '[image(s) shared earlier in this conversation, for reference:]' });
          currentParts.push(...carried);
        }
        currentParts.push(...mediaParts);
      }
      // Readable file attachments go last, after the visual media.
      currentParts.push(...docParts);

      // Remember this turn's shared media for upcoming follow-ups. (Images only — file contents
      // aren't carried; the bot re-reads a file on demand via read_attachment.)
      services.mediaContext.push(message.channel.id, sharedParts);

      // Images the bot may EDIT if asked: prefer real shared media (this turn or carried),
      // otherwise fall back to the author's avatar (for "edit my pfp"-style requests).
      const avatarParts = mediaParts.filter((p) => p.inlineData && !sharedParts.includes(p));
      const contentImages = sharedParts.length ? sharedParts : carried;
      const editableImages = (contentImages.length ? contentImages : avatarParts)
        .filter((p) => p.inlineData)
        .slice(-3) // most recent few (newest last in the buffer)...
        .reverse(); // ...newest first, so the latest image is the primary edit base

      const memoryRows = services.memory.recent();
      let contents = buildContents({ memoryRows, currentParts });

      // 7. Typing indicator.
      if (config.behavior.typingIndicator) message.channel.sendTyping().catch(() => {});

      // 7b. Verbose backend logging. `debug` shows the conversation flow; `trace` dumps the full
      // assembled prompt + conversation history (set logging.level accordingly to watch everything).
      logger.debug(
        `▶ ${target.username} (${target.id}) in #${message.channel?.name ?? 'DM'}: ` +
          `${JSON.stringify(message.content || '(no text)')}${modAuthorized ? '  [admin · moderation active]' : ''}`,
      );
      logger.trace(`system instruction (${systemInstruction.length} chars):\n${systemInstruction}`);
      logger.trace(`conversation sent to model (${contents.length} turns):\n${JSON.stringify(redactForLog(contents), null, 2)}`);

      // 8. Generate + tool-call loop. For an authorized admin we attach the ModerationRunner, add the
      // moderation tools, and raise the iteration cap so big multi-step agentic tasks can complete.
      const moderation = modAuthorized ? new ModerationRunner({ config, message, authorized: true }) : null;
      // Skills: bot admins can have the bot write/manage its own plugins (in a guild, not DMs).
      const skillsAuthorized =
        config.skills?.enabled !== false &&
        !!message.guild &&
        (config.discord.adminIds ?? []).includes(target.id);
      const tools = [
        ...toolDeclarations,
        ...(modAuthorized ? moderationTools : []),
        ...(skillsAuthorized ? skillTools : []),
      ];
      const maxIterations = modAuthorized ? (config.moderation?.maxIterations ?? 25) : MAX_TOOL_ITERATIONS;
      // Moderation runs reason better with thinking ON — enable it by default for these turns (under
      // DeepSeek mode). Tunable via moderation.thinking; ignored on the Gemini path.
      const generation = modAuthorized ? { thinking: config.moderation?.thinking !== false } : undefined;

      // Post the Confirm/Cancel prompt for anything this turn queued behind an admin's explicit OK:
      // destructive/server-wide moderation, and any skill code the model drafted (which stays inert
      // until confirmed — the model's context includes other users' remembered messages, so an
      // admin's turn alone isn't proof the admin asked for that code).
      // ponytail: services.skills is a single shared instance — two admins drafting skills in the
      // same second would share the queue; per-message queues if this ever runs multi-admin busy.
      const confirmPending = async () => {
        for (const runner of [moderation, services.skills]) {
          if (!runner?.hasPending()) continue;
          try {
            await finalizeModeration({ message, runner, config });
          } catch (err) {
            logger.error('Confirmation failed:', err.message);
          } finally {
            runner.pending = [];
            runner.discardDrafts?.();
          }
        }
      };

      const dispatcher = new ToolDispatcher({ config, message, services, editableImages, pendingImages, moderation, skillsAuthorized });
      const { text: finalText } = await runToolLoop({
        config,
        systemInstruction,
        contents,
        tools,
        generation,
        dispatcher,
        maxIterations,
      });

      // 9. Close the first-impression window if this message tipped it over.
      services.affection.maybeCloseImpressionWindow(target.id);

      // 10. Assemble final reply: clean emojis, strip model footer, append real footer.
      let body = services.emoji.clean(stripModelFooter(finalText), message.guild);
      const hasMedia = dispatcher.outbox.mediaUrls.length > 0 || (dispatcher.outbox.files ?? []).length > 0 || (dispatcher.outbox.stickerIds ?? []).length > 0 || (dispatcher.outbox.embeds ?? []).length > 0;
      // If the model produced no text (e.g. a PROHIBITED_CONTENT block) and there's nothing else to
      // show, don't post a lonely affection footer — that's the "blank message" symptom.
      if (!body && !hasMedia) {
        logger.warn('No reply text produced (likely a content block) — staying silent instead of posting an empty footer.');
        // Still ask for any queued confirmations — dropping them silently would strand the admin
        // waiting on a prompt that never comes.
        await confirmPending();
        return;
      }
      const footer = services.affection.renderFooter(dispatcher.affectionNetDelta);
      // Text + footer only — media (files/stickers/urls) goes out as its OWN message below so the
      // embeds render cleanly. Skip the footer when there's no body (media-only reply).
      const textContent = body ? [body, footer].filter(Boolean).join('\n') : '';

      // Count re-posted saved media the model pasted as a url in its own text (post_saved_media
      // already self-counts via media.use()).
      for (const item of dispatcher.searchedMedia) {
        if (item.url && textContent.includes(item.url)) mediaRepo.incrementUses(item.id);
      }

      // 11. Send: the text reply first, then any media as a separate message.
      logger.debug(`◀ reply (${body.length} chars${hasMedia ? ', +media' : ''}): ${JSON.stringify(body.slice(0, 300))}`);
      await sendReply(message, textContent, dispatcher.outbox);

      // 11b. Ask for any confirmations this turn queued (destructive moderation, new skill code).
      await confirmPending();

      // 12. Persist this exchange into rolling memory.
      services.memory.record({
        channelId: message.channel.id,
        userId: target.id,
        username: target.username,
        userText: message.content,
        botText: body,
      });
    } catch (err) {
      logger.error('Pipeline error:', err);
      await message.reply(FALLBACK_REPLY).catch(() => {});
    }
  };
}

async function sendReply(message, textContent, outbox) {
  const files = outbox.files ?? [];
  const stickers = (outbox.stickerIds ?? []).slice(0, 3);
  const mediaUrls = outbox.mediaUrls ?? [];
  const embeds = (outbox.embeds ?? []).slice(0, 10); // Discord allows up to 10 embeds per message
  const chunks = splitMessage(textContent);
  const baseAllowed = { repliedUser: false };

  // The text reply: threads under the user (first chunk replies, rest are follow-ups).
  let repliedYet = false;
  for (let i = 0; i < chunks.length; i++) {
    const payload = { content: chunks[i], allowedMentions: baseAllowed };
    if (i === 0) { await message.reply(payload); repliedYet = true; }
    else await message.channel.send(payload);
  }

  // Custom embeds (send_embed) for THIS channel — one message carrying them all. Wrapped so an
  // oversized/invalid embed can't take down the rest of the reply.
  if (embeds.length) {
    const payload = { embeds, allowedMentions: baseAllowed };
    try {
      if (!repliedYet) { await message.reply(payload); repliedYet = true; }
      else await message.channel.send(payload);
    } catch (err) {
      logger.warn(`Failed to send custom embed(s): ${err.message}`);
    }
  }

  // Media: EACH item goes out as its OWN separate message — so gifs/images/stickers embed naturally
  // and multiple of them don't merge into one cramped message. url-only items post as a link Discord
  // embeds; local files attach (so a deleted original can't break the embed); stickers one per send.
  // Each send is guarded so one rejected item (e.g. a sticker Discord refuses with 50081) can't
  // take down the rest of the reply.
  const mediaMsgs = [
    ...mediaUrls.map((url) => ({ payload: { content: url, allowedMentions: baseAllowed } })),
    ...files.map((f) => ({ payload: { files: [f], allowedMentions: baseAllowed } })),
    ...stickers.map((st) => ({ payload: { stickers: [st], allowedMentions: baseAllowed }, stickerId: st })),
  ];
  for (const { payload, stickerId } of mediaMsgs) {
    try {
      // The first message threads under the user (if no text reply did); the rest are follow-ups.
      if (!repliedYet) { await message.reply(payload); repliedYet = true; }
      else await message.channel.send(payload);
    } catch (err) {
      logger.warn(`Failed to send media message: ${err.message}`);
      // Refused sticker → fall back to posting its image, so the reply still shows SOMETHING.
      if (stickerId) {
        const st = message.guild?.stickers?.cache?.get(stickerId);
        if (st && st.format !== 3) { // 3 = Lottie, has no embeddable image
          const url = `https://media.discordapp.net/stickers/${stickerId}.${st.format === 4 ? 'gif' : 'png'}`;
          await message.channel.send({ content: url, allowedMentions: baseAllowed }).catch(() => {});
        }
      }
    }
  }
}

export default createMessageHandler;
