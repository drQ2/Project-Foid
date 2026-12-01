// !block @user [reason]  (or  !block <userId> [reason]) — admin only. Manually block a user so
// the bot ignores them entirely. Smart args: the player and reason can come in any order. Refuses
// the bot itself and other admins.

import { classifyArgs, resolveUser } from './_args.js';

export const name = 'block';
export const adminOnly = true;

export async function execute({ message, args, config, services }) {
  const client = message.client;

  const { players } = classifyArgs(args);
  const target = players.length ? await resolveUser(message, players[0]) : null;

  if (!target) {
    await reply(message, "Couldn't find that user. Ping them or give a valid user ID.");
    return;
  }
  if (target.id === client.user.id) {
    await reply(message, "I'm not blocking myself.");
    return;
  }
  if ((config.discord.adminIds ?? []).includes(target.id)) {
    await reply(message, "Can't block an admin.");
    return;
  }

  // Reason = everything that isn't the player token (numbers are kept — a reason can contain them).
  const reason = args.filter((a) => !/^(<@!?\d+>|\d{16,20})$/.test(a)).join(' ').trim() || 'manual block';
  services.block.block(target.id, reason, message.author.id);
  await reply(message, `🚫 Blocked **${target.username}**. They'll be ignored now.`);
}

function reply(message, content) {
  return message.reply({ content, allowedMentions: { repliedUser: false } });
}

export default { name, adminOnly, execute };
