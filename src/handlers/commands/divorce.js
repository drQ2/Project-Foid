// !divorce — end a marriage with the bot. Resets the caller's affection to 0 and force-locks the
// bot's global mood (default: angry) for the configured duration. Admins may force-divorce someone
// else with !divorce @user.

import { reply, classifyArgs, resolveUser } from './_shared.js';
import { marriagesRepo } from '../../db/repositories/marriages.js';
import { generateReaction } from '../../gemini/flavor.js';

export const name = 'divorce';

function isAdmin(config, userId) {
  return (config.discord.adminIds ?? []).includes(userId);
}

export async function execute({ message, args, config, services }) {
  const callerId = message.author.id;
  const admin = isAdmin(config, callerId);

  // Admin bypass: !divorce @user force-divorces that user. Otherwise you divorce yourself.
  const { players } = classifyArgs(args);
  const targetUser = admin && players.length ? await resolveUser(message, players[0]) : null;
  const targetId = targetUser ? targetUser.id : callerId;
  const username = targetUser
    ? targetUser.username
    : message.member?.displayName ?? message.author.username;

  if (!marriagesRepo.isMarried(targetId)) {
    await reply(message, targetId === callerId ? 'we were never married. 🙃' : `${username} isn't married to me.`);
    return;
  }

  // Tear it down: drop the marriage, zero the affection, force-lock the angry mood.
  marriagesRepo.divorce(targetId);
  services.affection.set(targetId, config.affection.min ?? 0, 'divorce');
  const divorceCfg = config.marriage?.divorce ?? {};
  services.moods?.force(divorceCfg.moodOnDivorce ?? 'angry', divorceCfg.forcedMoodDurationMinutes ?? 60);

  const reaction = await generateReaction({
    config,
    services,
    userId: targetId,
    username,
    situation:
      `${username} just DIVORCED you — walked out, threw it all away. You are FURIOUS, cold, and ` +
      `cut to the bone. Whatever you felt is gone, replaced with ice and contempt. Snap at them in ` +
      `1–2 short, bitter sentences.`,
    fallback: 'Fine. Get out. I never want to see your face again.',
  });

  await reply(message, `💔 ${reaction}`);
}

export default { name, execute };
