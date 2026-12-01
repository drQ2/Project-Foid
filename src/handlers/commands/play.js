// !play <youtube link | search terms> — stream audio from a link into your voice channel.
// Uses yt-dlp + ffmpeg under the hood (any yt-dlp-supported site works). A bare query is treated
// as a YouTube search. If the bot was in a live AI call, that's ended so music has the channel.

export const name = 'play';
export const aliases = ['p'];
export const guildOnly = true;

function reply(message, content) {
  return message.reply({ content, allowedMentions: { repliedUser: false } });
}

export async function execute({ message, args, config, services }) {
  if (!config.voice?.enabled || !services.music) {
    await reply(message, 'music playback is disabled.');
    return;
  }
  const query = args.join(' ').trim();
  if (!query) {
    await reply(message, `play what? try \`${config.discord.prefix}play <link or search>\`.`);
    return;
  }

  const member = message.member;
  if (!member?.voice?.channel) {
    await reply(message, 'join a voice channel first, then ask me to play.');
    return;
  }

  // End any live AI session in this guild so the music has the channel to itself.
  if (services.voice?.isConnected?.(message.guild.id)) {
    try { services.voice.leave(message.guild.id); } catch { /* ignore */ }
  }

  if (config.behavior?.typingIndicator) message.channel.sendTyping().catch(() => {});
  const res = await services.music.play(member, query);
  await reply(message, res.ok ? `🎵 Now playing: **${res.title}**` : `couldn't play that — ${res.error}`);
}

export default { name, aliases, guildOnly, execute };
