// Scheduled messages: queue a future channel/DM message, list pending, cancel. Delivery is the
// scheduler service's job (src/scheduler); these just write to the scheduled_messages table.

import { scheduledMessagesRepo } from '../../db/repositories/scheduledMessages.js';
import { MAX_HORIZON_MS, buildMessagePayload, resolveChannelOrCurrent, resolveMember } from './resolvers.js';

function computeRunAt(args) {
  if (args.atIso) {
    const t = Date.parse(args.atIso);
    if (Number.isNaN(t)) return { error: 'could not parse atIso — use ISO 8601, e.g. "2026-06-20T03:00:00Z"' };
    return { runAt: t };
  }
  const ms =
    (Number(args.delayHours) || 0) * 3_600_000 +
    (Number(args.delayMinutes) || 0) * 60_000 +
    (Number(args.delaySeconds) || 0) * 1_000;
  if (ms <= 0) return { error: 'provide a future time: delaySeconds / delayMinutes / delayHours, or an absolute atIso' };
  return { runAt: Date.now() + ms };
}

export async function scheduleMessage(ctx, args) {
  // Target: a DM (userId/username with no channel) or a channel (channelId/channelName).
  const wantsDm = (args.userId || args.username) && !(args.channelId || args.channelName);
  let kind;
  let targetId;
  let targetName;
  if (wantsDm) {
    const m = await resolveMember(ctx.guild, args);
    if (!m) return { error: 'could not find that user to DM' };
    kind = 'dm';
    targetId = m.id;
    targetName = m.user.username;
  } else {
    const channel = resolveChannelOrCurrent(ctx, args);
    if (!channel) return { error: 'channel not found (give a channel to post in, or a user to DM)' };
    if (typeof channel.send !== 'function') return { error: 'that channel cannot receive messages' };
    kind = 'channel';
    targetId = channel.id;
    targetName = channel.name;
  }

  // Validate the payload now so we don't queue something that can't send later.
  const payloadArgs = { content: args.content, embed: args.embed, mediaUrls: args.mediaUrls, allowMentions: args.allowMentions };
  const built = buildMessagePayload(payloadArgs);
  if (built.error) return built;
  if (built.empty) return { error: 'nothing to schedule — provide content, an embed, and/or mediaUrls' };

  const when = computeRunAt(args);
  if (when.error) return when;
  if (when.runAt <= Date.now()) return { error: 'the scheduled time must be in the future' };
  if (when.runAt > Date.now() + MAX_HORIZON_MS) return { error: 'too far out — schedule within 90 days' };

  const id = scheduledMessagesRepo.add({
    kind,
    targetId,
    targetName,
    guildId: ctx.guild.id,
    payload: payloadArgs,
    runAt: when.runAt,
    createdBy: ctx.actorId,
  });
  return { success: true, action: 'schedule_message', id, kind, target: targetName, runAt: new Date(when.runAt).toISOString() };
}

export function listScheduledMessages() {
  const scheduled = scheduledMessagesRepo.pending(50).map((r) => {
    let preview = '';
    try {
      const p = JSON.parse(r.payload);
      preview = p.content
        ? String(p.content).slice(0, 80)
        : p.embed?.title
          ? `[embed] ${p.embed.title}`
          : p.mediaUrls?.length
            ? '[media]'
            : '';
    } catch {
      /* ignore */
    }
    return { id: r.id, kind: r.kind, target: r.target_name ?? r.target_id, runAt: new Date(r.run_at).toISOString(), preview };
  });
  return { success: true, count: scheduled.length, scheduled };
}

export function cancelScheduledMessage(ctx, args) {
  const id = Number(args.id);
  if (!id) return { error: 'a numeric id is required (from list_scheduled_messages)' };
  const changes = scheduledMessagesRepo.cancel(id);
  return changes ? { success: true, action: 'cancel_scheduled_message', id } : { error: `no pending scheduled message with id ${id}` };
}
