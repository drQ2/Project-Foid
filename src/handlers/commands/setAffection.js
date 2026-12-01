// !set_affection @user <num>  (or  !set_affection <userId> <num>) — admin only.
// Sets a user's affection to an absolute value (clamped to the configured range). Smart args:
// the player (mention or id) and the number can come in any order. Refuses the bot / other bots,
// and validates the target exists before doing anything.

import { classifyArgs, resolveUser } from './_args.js';

export const name = 'set_affection';
export const adminOnly = true;

export async function execute({ message, args, config, services }) {
  const client = message.client;
  const prefix = config.discord.prefix;

  // Smart args: target = first player token, value = first integer — order doesn't matter.
  const { players, nums } = classifyArgs(args);
  const value = nums.length ? nums[0] : NaN;
  if (!players.length || Number.isNaN(value)) {
    await reply(message, `Usage: \`${prefix}set_affection @user <number>\` (you can use a user ID instead of a ping, in any order).`);
    return;
  }

  const target = await resolveUser(message, players[0]);

  if (!target) {
    await reply(message, "Couldn't find that user. Ping them or give a valid user ID.");
    return;
  }
  if (target.id === client.user.id) {
    await reply(message, "I'm not assigning myself a number.");
    return;
  }
  if (target.bot) {
    await reply(message, "Can't set affection for a bot.");
    return;
  }

  const min = config.affection.min;
  const max = config.affection.max;
  const stored = services.affection.set(target.id, value, `set by ${message.author.username}`);
  const clampedNote = value !== stored ? ` (clamped from ${value} to the ${min}–${max} range)` : '';

  await reply(message, `Set **${target.username}**'s affection to **${stored}**/${max}${clampedNote}.`);
}

function reply(message, content) {
  return message.reply({ content, allowedMentions: { repliedUser: false } });
}

export default { name, adminOnly, execute };
