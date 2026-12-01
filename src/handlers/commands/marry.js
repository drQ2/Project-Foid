// !marry — marry the bot. Requires BOTH maxed affection and enough interactions
// (config.marriage.minInteractions). Admins may force-marry someone with !marry @user,
// skipping both gates. Marriage freezes affection at max (enforced in AffectionService).

import { reply, classifyArgs, resolveUser } from './_shared.js';
import { marriagesRepo } from '../../db/repositories/marriages.js';
import { usersRepo } from '../../db/repositories/users.js';
import { generateReaction } from '../../gemini/flavor.js';

export const name = 'marry';

function isAdmin(config, userId) {
  return (config.discord.adminIds ?? []).includes(userId);
}

export async function execute({ message, args, config, services }) {
  if (config.marriage?.enabled === false) {
    await reply(message, "marriage isn't a thing right now.");
    return;
  }
  const callerId = message.author.id;
  const admin = isAdmin(config, callerId);
  const max = config.affection.max;
  const minInteractions = config.marriage?.minInteractions ?? 100;

  const { players } = classifyArgs(args);
  const targetUser = admin && players.length ? await resolveUser(message, players[0]) : null;

  // --- admin force-marry a target (skip the gates) ---
  if (targetUser) {
    if (marriagesRepo.isMarried(targetUser.id)) {
      await reply(message, `${targetUser.username} is already married to me. 💍`);
      return;
    }
    marriagesRepo.marry(targetUser.id);
    services.affection.set(targetUser.id, max, 'admin marriage');
    await reply(message, `💍 done — <@${targetUser.id}> and I are married now.`);
    return;
  }

  // --- self marriage (requires maxed affection + enough shared history) ---
  if (marriagesRepo.isMarried(callerId)) {
    await reply(message, "we're already married, you sweetheart. 💍");
    return;
  }
  const row = usersRepo.get(callerId);
  const interactions = row?.interaction_count ?? 0;
  if (interactions < minInteractions) {
    await reply(
      message,
      `not yet... we barely know each other. talk to me more first. 💍 ` +
        `(**${interactions}/${minInteractions}** interactions)`,
    );
    return;
  }
  if (services.affection.getAffection(callerId) < max) {
    await reply(message, 'not yet... my affection for you needs to be maxed first. 💍 (ask me again when we truly mean something to each other.)');
    return;
  }

  marriagesRepo.marry(callerId);
  services.affection.set(callerId, max, 'marriage');

  const username = message.member?.displayName ?? message.author.username;
  const reaction = await generateReaction({
    config,
    services,
    userId: callerId,
    username,
    married: true,
    situation: `${username} just proposed to you and you said YES. You are overjoyed, head over heels, completely theirs. React in 1–2 happy, loving sentences.`,
    fallback: '...yes. a thousand times yes. we are married now, forever. 💞',
  });
  await reply(message, `💍 ${reaction}`);
}

export default { name, execute };
