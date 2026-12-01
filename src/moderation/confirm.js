// Confirmation step for queued destructive/bulk moderation actions. Posts a plan summary with
// Confirm/Cancel buttons, waits (scoped to the requesting admin) for a decision, then executes the
// queued actions and edits the message into a results report. Times out safely with no actions taken.

import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ComponentType } from 'discord.js';

import { logger } from '../core/logger.js';

function formatResult(r) {
  if (r.error) return `⚠️ ${r.summary} — ${r.error}`;
  if (r.affected != null) return `✅ ${r.summary} — ${r.affected} done${r.failed ? `, ${r.failed} failed` : ''}`;
  return `✅ ${r.summary}`;
}

// Returns null if there was nothing to confirm; otherwise { confirmed, timedOut?, results? }.
export async function finalizeModeration({ message, runner, config }) {
  if (!runner?.hasPending?.()) return null;

  const timeoutSec = config.moderation?.confirmTimeoutSeconds ?? 60;
  const list = runner.pending.map((p, i) => `**${i + 1}.** ${p.summary}`).join('\n');
  const prompt =
    `⚠️ **These actions need your confirmation** (destructive or server-wide):\n${list}\n\n` +
    `Only **${message.author.username}** can decide — within ${timeoutSec}s.`;

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('mod_confirm').setLabel('Confirm').setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId('mod_cancel').setLabel('Cancel').setStyle(ButtonStyle.Secondary),
  );

  let promptMsg;
  try {
    promptMsg = await message.reply({ content: prompt.slice(0, 2000), components: [row], allowedMentions: { repliedUser: false } });
  } catch (err) {
    logger.warn(`could not post moderation confirmation: ${err.message}`);
    runner.pending = [];
    return { confirmed: false };
  }

  let interaction;
  try {
    interaction = await promptMsg.awaitMessageComponent({
      componentType: ComponentType.Button,
      time: timeoutSec * 1000,
      filter: (i) => i.user.id === message.author.id && ['mod_confirm', 'mod_cancel'].includes(i.customId),
    });
  } catch {
    runner.pending = [];
    await promptMsg.edit({ content: '⌛ Confirmation timed out — no further actions were taken.', components: [] }).catch(() => {});
    return { confirmed: false, timedOut: true };
  }

  if (interaction.customId === 'mod_cancel') {
    runner.pending = [];
    await interaction.update({ content: '❌ Cancelled — no further actions were taken.', components: [] }).catch(() => {});
    return { confirmed: false };
  }

  await interaction.update({ content: `✅ Confirmed — running ${runner.pending.length} action(s)…`, components: [] }).catch(() => {});
  const results = await runner.runConfirmed();
  const report = results.map(formatResult).join('\n');
  await promptMsg.edit({ content: `**Done.**\n${report}`.slice(0, 2000), components: [] }).catch(() => {});
  return { confirmed: true, results };
}

export default finalizeModeration;
