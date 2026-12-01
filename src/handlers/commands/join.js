// !join [@user] — force the bot into a voice channel: the given user's VC, or the caller's.
// Smart args: accepts a mention or a raw user id, in any position.

import { classifyArgs } from './_args.js';

export const name = 'join';
export const guildOnly = true;

export async function execute({ message, args, config, services }) {
  if (!config.voice?.enabled) {
    await reply(message, 'voice is disabled in config.');
    return;
  }
  const { players } = classifyArgs(args);
  let member = message.mentions.members?.first() ?? null;
  if (!member && players.length) {
    member = await message.guild?.members.fetch(players[0]).catch(() => null);
  }
  member = member ?? message.member;
  if (!member) {
    await reply(message, "couldn't resolve who to follow into voice.");
    return;
  }
  const res = await services.voice.joinForMember(member);
  await reply(
    message,
    res.ok ? `🔊 joining **${res.channel}**.` : `couldn't join: ${res.error}`,
  );
}

function reply(message, content) {
  return message.reply({ content, allowedMentions: { repliedUser: false } });
}

export default { name, guildOnly, execute };
