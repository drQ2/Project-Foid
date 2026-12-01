// !r34 <tags> — search rule34.xxx. Tags are space-separated; prefix one with '-' to exclude it,
// and a bare number sets how many results to send (order-independent, per the _args convention):
//   !r34 cat_girl                !r34 cat_girl -ai_generated                !r34 3 cat_girl
//
// Gated on config.rule34: the command only runs in NSFW channels (unless requireNsfwChannel is
// off), optionally only in allowedChannels, optionally admin-only. Filtering/blacklisting lives in
// services/rule34.js.

import { EmbedBuilder } from 'discord.js';

import { searchRule34 } from '../../services/rule34.js';
import { classifyArgs, reply } from './_shared.js';

export const name = 'r34';
export const aliases = ['rule34'];

// Channel gate. Returns an error string, or null when the channel is allowed.
function channelGate(message, cfg) {
  const allowed = cfg.allowedChannels ?? [];
  if (allowed.length && !allowed.includes(message.channel.id)) {
    return 'not in this channel.';
  }
  if (cfg.requireNsfwChannel !== false) {
    // DMs have no NSFW flag; allowInDms decides whether they count as safe to use.
    if (!message.guild) {
      return cfg.allowInDms ? null : 'that only works in a server NSFW channel.';
    }
    // Threads inherit the age gate from their parent channel.
    const nsfw = message.channel.nsfw ?? message.channel.parent?.nsfw ?? false;
    if (!nsfw) return 'that only works in an age-restricted (NSFW) channel.';
  }
  return null;
}

function buildEmbed(post, cfg, query) {
  const embed = new EmbedBuilder()
    .setColor(cfg.embedColor ?? 0xaa0000)
    .setTitle(`#${post.id}`)
    .setURL(post.pageUrl)
    .setImage(post.fileUrl);

  const footer = [`⭐ ${post.score}`, post.rating];
  if (query) footer.push(query);
  embed.setFooter({ text: footer.filter(Boolean).join(' · ').slice(0, 2048) });

  if (cfg.showTags !== false && post.tags.length) {
    const max = cfg.maxTagsShown ?? 12;
    const shown = post.tags.slice(0, max).join(', ');
    const more = post.tags.length > max ? ` … +${post.tags.length - max}` : '';
    embed.addFields({ name: 'Tags', value: `\`${shown}\`${more}`.slice(0, 1024), inline: false });
  }
  return embed;
}

export async function execute({ message, args, config, services: _services }) {
  const cfg = config.rule34 ?? {};
  const p = config.discord.prefix;

  if (!cfg.enabled) {
    await reply(message, 'that command is disabled.');
    return;
  }
  if (cfg.adminOnly && !(config.discord.adminIds ?? []).includes(message.author.id)) {
    await reply(message, "you don't have permission to use that.");
    return;
  }
  const gated = channelGate(message, cfg);
  if (gated) {
    await reply(message, gated);
    return;
  }

  // A bare number = how many results; everything else is the tag query.
  const { nums, words } = classifyArgs(args);
  const tags = words.join(' ').trim();
  if (!tags && !cfg.allowEmptyTags) {
    await reply(message, `search for what? try \`${p}r34 <tags>\` (space-separated, \`-tag\` to exclude).`);
    return;
  }

  if (config.behavior?.typingIndicator) message.channel.sendTyping().catch(() => {});
  const result = await searchRule34({ config, tags, count: nums[0] ?? null, userId: message.author.id });
  if (!result.ok) {
    await reply(message, result.error);
    return;
  }

  // Videos can't render inside an embed, so those go out as a plain link Discord embeds itself.
  const spoiler = Boolean(cfg.spoiler);
  const embeds = [];
  const links = [];
  for (const post of result.posts) {
    if (post.isVideo || cfg.embed === false) {
      links.push(spoiler ? `|| ${post.fileUrl} ||` : `<${post.pageUrl}>\n${post.fileUrl}`);
    } else {
      embeds.push(buildEmbed(post, cfg, tags));
    }
  }

  if (embeds.length) await reply(message, { embeds: embeds.slice(0, 10) });
  for (let i = 0; i < links.length; i++) {
    if (!embeds.length && i === 0) await reply(message, links[i]);
    else await message.channel.send({ content: links[i], allowedMentions: { repliedUser: false } });
  }

  // Optionally tidy the invoking message away (keeps NSFW channels less cluttered).
  if (cfg.deleteCommandMessage) await message.delete().catch(() => {});
}

export default { name, aliases, execute };
