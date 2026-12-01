// !leave — make the bot leave its current voice channel (stops music playback and/or a live call).

export const name = 'leave';
export const guildOnly = true;

export async function execute({ message, services }) {
  const guildId = message.guild.id;
  const leftMusic = services.music?.leave(guildId) ?? false;
  const leftVoice = services.voice?.leave(guildId) ?? false;
  await reply(message, leftMusic || leftVoice ? '👋 left the voice channel.' : "i'm not in a voice channel.");
}

function reply(message, content) {
  return message.reply({ content, allowedMentions: { repliedUser: false } });
}

export default { name, guildOnly, execute };
