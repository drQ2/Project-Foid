// !leaderboard / !lb — server ranking by interaction count, with each user's affection as a /10
// rating. Top-N get medals. Running it also refreshes the cached top-N used for context rank
// injection.

import { EmbedBuilder } from 'discord.js';

import { BRAND_COLOR } from './_shared.js';

export const name = 'leaderboard';
export const aliases = ['lb'];

const MEDALS = ['🥇', '🥈', '🥉'];
const SHOW = 10;

function badge(rank, topN) {
  return rank <= topN ? MEDALS[rank - 1] ?? `**#${rank}**` : `**#${rank}**`;
}

function ratingOutOfTen(affection, max) {
  const v = (affection / (max || 1)) * 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export async function execute({ message, config, services }) {
  if (!services.leaderboard) return;

  services.leaderboard.refresh(); // also refreshes the cached top-N for context injection

  const topN = config.leaderboard?.topN ?? 3;
  const rows = services.leaderboard.interactionList(SHOW);
  const max = config.affection.max;
  const lines = rows.map(
    (r, i) => `${badge(i + 1, topN)} <@${r.user_id}> (${ratingOutOfTen(r.affection, max)}/10) — 💬 **${r.interaction_count}**`,
  );

  const embed = new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle('🏆 Leaderboard — 💬 Interactions')
    .setDescription(lines.length ? lines.join('\n') : 'Nobody on the board yet.')
    .setFooter({ text: 'Ranked by interactions · affection shown as /10' });

  await message.reply({ embeds: [embed], allowedMentions: { parse: [] } });
}

export default { name, aliases, execute };
