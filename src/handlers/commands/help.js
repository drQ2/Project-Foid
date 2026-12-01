// !help — lists every command, grouped.

import { EmbedBuilder } from 'discord.js';

import { BRAND_COLOR } from './_shared.js';

export const name = 'help';

export async function execute({ message, config }) {
  const p = config.discord.prefix;
  const isAdmin = (config.discord.adminIds ?? []).includes(message.author.id);
  const voice = Boolean(config.voice?.enabled);
  const marriage = config.marriage?.enabled !== false;

  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle(`${config.personaName ?? 'Bot'} — Commands`)
    .setDescription(`Prefix: \`${p}\` · just talk to me by mentioning or replying, too.`);

  const social = [
    `\`${p}profile [@user]\` — affection, stats & a blurb`,
    `\`${p}leaderboard\` / \`${p}lb\` — most active users`,
  ];
  if (marriage) {
    social.push(
      `\`${p}marry\` — marry me (at max affection, after enough interactions)`,
      `\`${p}divorce\` — end it (I won't take it well)`,
    );
  }
  social.push(`\`${p}help\` — this list`);
  embed.addFields({ name: '💞 Profile & Bonds', value: social.join('\n'), inline: false });

  if (voice) {
    embed.addFields({
      name: '🔊 Voice',
      value: [
        `\`${p}join [@user]\` — join a voice channel`,
        `\`${p}play <link/search>\` — play audio from YouTube`,
        `\`${p}leave\` — leave the voice channel`,
      ].join('\n'),
      inline: false,
    });
  }

  if (config.rule34?.enabled && (!config.rule34.adminOnly || isAdmin)) {
    embed.addFields({
      name: '🔞 NSFW',
      value: [
        `\`${p}r34 <tags>\` — search rule34 (NSFW channels only)`,
        `_space-separated tags · \`-tag\` excludes · a number sets how many_`,
      ].join('\n'),
      inline: false,
    });
  }

  if (isAdmin) {
    embed.addFields({
      name: '🛠️ Admin',
      value: [
        `\`${p}set_affection @user <num>\``,
        `\`${p}block @user\` · \`${p}unblock @user\``,
        `\`${p}swap_persona [name]\` · \`${p}forget\``,
        `\`${p}reload [skill]\` — re-import a hand-edited skill`,
        `\`${p}voice [name]\` (TTS voice) · \`/type\` (puppet)`,
        `_bypass:_ \`${p}marry\`/\`${p}divorce\` \`@user\` force`,
      ].join('\n'),
      inline: false,
    });
  }

  await message.reply({ embeds: [embed], allowedMentions: { repliedUser: false } });
}

export default { name, execute };
