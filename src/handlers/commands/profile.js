// !profile [@user] — shows a user's affection (as a /10 rating + bar), tier, interaction
// count, first-impression status, and a short in-character AI blurb about them. The embed
// layout is isolated in buildProfileEmbed() so a custom design drops straight in.

import { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';

import { usersRepo } from '../../db/repositories/users.js';
import { artifactsRepo } from '../../db/repositories/artifacts.js';
import { mediaRepo } from '../../db/repositories/media.js';
import { marriagesRepo } from '../../db/repositories/marriages.js';
import { generateFlavor } from '../../gemini/flavor.js';
import { BRAND_COLOR } from './_shared.js';
import { classifyArgs, resolveUser } from './_args.js';

export const name = 'profile';

export async function execute({ message, args, config, services }) {
  // Target = first player token (mention or raw id, any position), else the caller.
  const { players } = classifyArgs(args);
  const target = (players.length ? await resolveUser(message, players[0]) : null) ?? message.author;

  // Unique interaction: profiling the bot itself gets a special self-card, no DB/affection.
  if (target.id === message.client.user.id) {
    const mood = services.moods?.enabled ? services.moods.currentMood() : null;
    const stats = {
      usersKnown: usersRepo.count(),
      memoriesSaved: artifactsRepo.countAll(),
      savedMedia: mediaRepo.count(),
      totalInteractions: usersRepo.totalInteractions(),
      uptimeSeconds: process.uptime(),
      models: activeModels(config),
      mood: mood ? { emoji: mood.emoji, name: mood.name, description: mood.description } : null,
      moodLocked: services.moods?.isLocked() ?? false,
      moodLockRemaining: services.moods?.lockRemaining() ?? null,
    };
    await message.reply({
      embeds: [buildSelfEmbed(message.client.user, config.personaName, stats)],
      allowedMentions: { repliedUser: false },
    });
    return;
  }

  const blocked = services.block.isBlocked(target.id);

  // Only registered users can be profiled — unless they're blocked, which we still surface.
  const row = usersRepo.get(target.id);
  if (!row && !blocked) {
    await message.reply({
      content: `i don't know ${target.username} yet — they haven't talked to me, so there's nothing to show.`,
      allowedMentions: { repliedUser: false },
    });
    return;
  }

  const affection = row ? row.affection : config.affection.default;
  const { tier } = services.personality.load(affection);

  // No AI blurb for blocked (or never-seen) users — skip the Gemini call entirely.
  let description = null;
  if (!blocked && row) {
    if (config.behavior?.typingIndicator) message.channel.sendTyping().catch(() => {});
    const { text: personaText } = services.personality.load(affection);
    description = await generateUserDescription({ config, services, target, row, tier, personaText });
  }

  const married = marriagesRepo.isMarried(target.id);

  const userData = {
    user: target,
    avatarUrl: target.displayAvatarURL({ extension: 'png', size: 256 }),
    affection,
    affectionMin: config.affection.min,
    affectionMax: config.affection.max,
    tierName: tier.name,
    interactionCount: row ? row.interaction_count : 0,
    firstImpressionDone: row ? Boolean(row.first_impression_done) : false,
    description,
    blocked,
    married,
  };

  const embed = buildProfileEmbed(userData);

  // Profile button: "What I remember" (artifacts).
  const btnRow = new ActionRowBuilder();
  if (config.artifacts?.enabled && config.artifacts?.profileButton) {
    btnRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`artifacts:${target.id}`)
        .setLabel('🗂 What I remember')
        .setStyle(ButtonStyle.Secondary),
    );
  }
  const components = btnRow.components.length ? [btnRow] : [];

  await message.reply({ embeds: [embed], components, allowedMentions: { repliedUser: false } });
}

// Generates a 1–2 sentence, in-character impression of the user that follows the persona
// and is colored by current affection. Returns null on any failure (embed still renders).
async function generateUserDescription({ config, services, target, row, tier, personaText }) {
  if (!config.gemini?.apiKey) return null;
  const history = services.memory
    .recentForUser(target.id, 15)
    .map((r) => r.content)
    .join('\n');

  const systemInstruction =
    `${personaText.trim()}\n\n---\n\n` +
    `You are writing a tiny profile blurb about a user, in your own voice and fully in ` +
    `character. Your current affection toward them is ${row.affection}/${config.affection.max} ` +
    `(tier: ${tier.name}); let that color your tone exactly as it would in chat. Output ONLY ` +
    `1–2 short sentences describing your impression of them — no greeting, no quotes, no ` +
    `markdown headers, no affection footer.`;

  const userText =
    `User: ${target.username} (id: ${target.id}). Interactions so far: ${row.interaction_count}.\n` +
    (history ? `Some things they've said to you:\n${history}\n\n` : `You don't have much history with them yet.\n\n`) +
    `Write your in-character impression of them for their profile card.`;

  // Shared helper handles thinking-off + scrub + fallback; empty → null (no blurb).
  const text = await generateFlavor({ config, systemInstruction, userText, maxOutputTokens: 250, fallback: '' });
  return text ? text.slice(0, 600) : null;
}

// Self-card shown when someone runs !profile on the bot. Persona-agnostic on purpose —
// only neutral system facts + live stats, nothing tied to the current character, so it stays
// correct if you swap personas. Titled with the persona display name. Stats are one tidy
// description block instead of a wall of header fields.
export function buildSelfEmbed(botUser, displayName, stats = {}) {
  const name = displayName || botUser.username;

  // Mood block: emoji + name, whether it's self-chosen or forced, and the mood's hint.
  const m = stats.mood;
  let moodValue = '🎭 —';
  if (m) {
    const head = `🎭 ${m.emoji ? `${m.emoji} ` : ''}**${m.name}** · ${stats.moodLocked ? `🔒 forced (${stats.moodLockRemaining} left)` : 'self-chosen'}`;
    moodValue = `${head}\n-# "${m.description}"`;
  }

  // Every model in use right now, one labeled line each (text/vision split when DeepSeek mode is on,
  // image gen, and voice). Falls back to a dash if somehow empty.
  const models = stats.models ?? [];
  const modelsValue = models.length
    ? models.map((mo) => `• **${mo.label}** — \`${mo.value}\``).join('\n')
    : '—';

  return new EmbedBuilder()
    .setColor(BRAND_COLOR)
    .setTitle(`${name} System Status`)
    .setThumbnail(botUser.displayAvatarURL({ extension: 'png', size: 256 }))
    .addFields(
      { name: 'Network', value: `👥 **${stats.usersKnown ?? 0}** Known\n💬 **${stats.totalInteractions ?? 0}** Interactions`, inline: true },
      { name: 'Storage', value: `🗂️ **${stats.memoriesSaved ?? 0}** Memories\n🖼️ **${stats.savedMedia ?? 0}** Saved`, inline: true },
      { name: 'System', value: `⏱️ Uptime: ${formatUptime(stats.uptimeSeconds ?? 0)}`, inline: true },
      { name: '🧠 Models', value: modelsValue, inline: false },
      { name: 'Current Mood', value: moodValue, inline: false },
    )
    .setFooter({ text: `ID: ${botUser.id}` })
    .setTimestamp();
}

// The set of models the bot is actively using, derived from the live config: DeepSeek mode splits
// text (DeepSeek) from vision (Gemini); otherwise Gemini chat handles both. Plus image gen and the
// active voice model(s). Only includes entries whose model is actually configured.
function activeModels(config) {
  const list = [];
  if (config.deepseek?.enabled) {
    list.push({ label: 'Text', value: config.deepseek.models?.chat });
    list.push({ label: 'Vision', value: config.gemini?.models?.chat });
  } else {
    list.push({ label: 'Chat', value: config.gemini?.models?.chat });
  }
  if (config.imageGeneration?.enabled) {
    list.push({ label: 'Image', value: config.gemini?.models?.image });
  }
  if (config.voice?.enabled) {
    if ((config.voice.mode ?? 'live') === 'live') {
      list.push({ label: 'Voice', value: config.voice.liveModel });
    } else {
      list.push({ label: 'Voice (STT)', value: config.voice.sttModel });
      list.push({ label: 'Voice (TTS)', value: config.voice.tts?.model });
    }
  }
  return list.filter((m) => m.value);
}

// Human-readable uptime, e.g. 90061s -> "1d 1h 1m".
function formatUptime(seconds) {
  let s = Math.floor(seconds);
  const d = Math.floor(s / 86400);
  s %= 86400;
  const h = Math.floor(s / 3600);
  s %= 3600;
  const m = Math.floor(s / 60);
  const parts = [];
  if (d) parts.push(`${d}d`);
  if (h) parts.push(`${h}h`);
  parts.push(`${m}m`);
  return parts.join(' ');
}

// ----------------------------------------------------------------------------
// <-- CUSTOM EMBED GOES HERE
// Replace the body of this function with your own design. Everything it needs is on
// the `data` object (see the userData shape above): user, avatarUrl, affection,
// affectionMin/Max, tierName, interactionCount, firstImpressionDone, description,
// married, blocked. The small presentation helpers below (rating, bar, color) are part
// of this custom zone — tweak or remove them freely.
// ----------------------------------------------------------------------------
export function buildProfileEmbed(data) {
  const rating = ratingOutOfTen(data.affection, data.affectionMin, data.affectionMax);

  const embed = new EmbedBuilder()
    .setTitle(`${data.married ? '💍 ' : ''}${data.user.username}'s Profile`)
    .setThumbnail(data.avatarUrl)
    .setColor(affectionColor(data.affection, data.affectionMin, data.affectionMax))
    .setFooter({ text: `User ID: ${data.user.id}` });

  // Affection gets its own full-width row with a visual bar.
  const affValue = data.married
    ? `${affectionBar(data.affectionMax, data.affectionMin, data.affectionMax)} 💞 **∞ / 10** (Married)`
    : `${affectionBar(data.affection, data.affectionMin, data.affectionMax)} **${rating}/10** (${data.tierName})`;
  embed.addFields({ name: '❤️ Affection', value: affValue, inline: false });

  embed.addFields({ name: 'Interactions', value: `${data.interactionCount} total`, inline: true });

  if (data.blocked) {
    embed.setColor(0xed4245); // red
    embed.setTitle(`🚫 ${data.user.username} — BLOCKED`);
    embed.setDescription('**BLOCKED** — the bot ignores this user.');
  } else if (data.description) {
    embed.setDescription(`*${data.description}*`); // italicized blurb
  }
  return embed;
}

// --- presentation helpers (part of the custom embed zone) ---

// A 10-segment visual affection bar, e.g. "▰▰▰▰▰▰▰▱▱▱".
function affectionBar(affection, min, max) {
  const span = max - min || 1;
  const filled = Math.max(0, Math.min(10, Math.round(((affection - min) / span) * 10)));
  return '▰'.repeat(filled) + '▱'.repeat(10 - filled);
}

// Affection on a 0–10 scale (e.g. 10/100 -> "1", 73/100 -> "7.3", 100/100 -> "10").
function ratingOutOfTen(affection, min, max) {
  const span = max - min || 1;
  const value = ((affection - min) / span) * 10;
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

// Smooth color gradient from red (low affection) through yellow to green (high affection).
function affectionColor(affection, min, max) {
  const span = max - min || 1;
  const t = Math.max(0, Math.min(1, (affection - min) / span));
  const hue = t * 120; // 0 = red, 60 = yellow, 120 = green
  return hslToInt(hue, 0.65, 0.5);
}

// HSL (h in degrees, s/l in 0..1) -> 0xRRGGBB integer for EmbedBuilder.setColor.
function hslToInt(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const R = Math.round((r + m) * 255);
  const G = Math.round((g + m) * 255);
  const B = Math.round((b + m) * 255);
  return (R << 16) | (G << 8) | B;
}

export default { name, execute, buildProfileEmbed };
