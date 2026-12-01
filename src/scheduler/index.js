// Background scheduler for the schedule_message tool. Polls the scheduled_messages table on an
// interval and sends any that are due (to a channel or a DM), rebuilding the stored payload
// (text/embed/media) the same way the live send tools do. Survives restarts since everything lives
// in SQLite — a message scheduled before a reboot still fires after it.

import { logger } from '../core/logger.js';
import { scheduledMessagesRepo } from '../db/repositories/scheduledMessages.js';
import { buildMessagePayload } from '../moderation/actions.js';

export function createScheduler({ config, client }) {
  const pollSec = Math.max(10, config.scheduler?.pollIntervalSeconds ?? 30);
  let timer = null;

  async function deliver(row) {
    const payloadArgs = JSON.parse(row.payload);
    const built = buildMessagePayload(payloadArgs);
    if (built.error || built.empty) {
      scheduledMessagesRepo.setStatus(row.id, 'failed', built.error ?? 'empty payload');
      return;
    }
    const sendable = {
      content: built.content,
      embeds: built.embeds,
      files: built.files,
      allowedMentions: payloadArgs.allowMentions ? undefined : { parse: [] },
    };

    if (row.kind === 'dm') {
      const user = await client.users.fetch(row.target_id);
      await user.send(sendable);
    } else {
      const channel = await client.channels.fetch(row.target_id);
      if (!channel?.send) throw new Error('target channel is gone or not sendable');
      await channel.send(sendable);
    }
    scheduledMessagesRepo.setStatus(row.id, 'sent', null);
    logger.info(`Scheduled message #${row.id} sent (${row.kind} → ${row.target_name ?? row.target_id}).`);
  }

  async function tick() {
    let due = [];
    try {
      due = scheduledMessagesRepo.due(Date.now(), 20);
    } catch (err) {
      logger.debug(`scheduler poll failed: ${err.message}`);
      return;
    }
    for (const row of due) {
      try {
        await deliver(row);
      } catch (err) {
        scheduledMessagesRepo.setStatus(row.id, 'failed', String(err.message ?? err).slice(0, 200));
        logger.warn(`Scheduled message #${row.id} failed: ${err.message}`);
      }
    }
  }

  return {
    start() {
      if (timer) return;
      tick(); // fire any already-overdue ones immediately on boot
      timer = setInterval(tick, pollSec * 1000);
      timer.unref?.();
      logger.info(`Scheduler started (polling every ${pollSec}s).`);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

export default createScheduler;
