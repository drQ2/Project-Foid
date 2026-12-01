// !unblock @user  (or  !unblock <userId>) — admin only. Lifts a block. Smart args: mention or id.

import { classifyArgs, resolveUser } from './_args.js';

export const name = 'unblock';
export const adminOnly = true;

export async function execute({ message, args, services }) {
  const { players } = classifyArgs(args);
  const target = players.length ? await resolveUser(message, players[0]) : null;

  if (!target) {
    await reply(message, "Couldn't find that user. Ping them or give a valid user ID.");
    return;
  }

  const removed = services.block.unblock(target.id);
  await reply(
    message,
    removed ? `✅ Unblocked **${target.username}**.` : `**${target.username}** wasn't blocked.`,
  );
}

function reply(message, content) {
  return message.reply({ content, allowedMentions: { repliedUser: false } });
}

export default { name, adminOnly, execute };
