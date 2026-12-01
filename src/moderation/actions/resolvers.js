// Shared helpers for the moderation actions: name→entity resolvers, permission-name mapping, the
// protected-target guard wrapper, and the message-payload builder. Every action module imports from
// here. Each executor takes a shared `ctx` = { guild, client, config, botId, actorId, channel, reason }.

import { ChannelType, PermissionFlagsBits } from 'discord.js';

import { isProtectedTarget } from '../guard.js';
import { buildCustomEmbed } from '../../gemini/embeds.js';

// Direct-media file extensions — such URLs are attached as real files; other links ride in content
// so Discord unfurls them (e.g. tenor/giphy page links).
export const MEDIA_EXT = /\.(gif|mp4|webm|mov|png|jpe?g|webp)$/i;
export const MAX_HORIZON_MS = 90 * 24 * 60 * 60 * 1000; // schedule at most 90 days out

// --- permission-name mapping ---------------------------------------------------------------------

// discord.js exposes permission flags as camelCase keys (BanMembers, ManageChannels, …). Accept any
// casing/spacing/underscores from the model and normalize to the canonical key.
const PERM_LOOKUP = new Map(Object.keys(PermissionFlagsBits).map((k) => [k.toLowerCase(), k]));
function norm(name) {
  return String(name).toLowerCase().replace(/[\s_-]/g, '');
}
// Canonical flag key for a loosely-typed permission name (or undefined if unknown).
export function permKey(name) {
  return PERM_LOOKUP.get(norm(name));
}
export function resolvePermissionNames(names) {
  const bits = [];
  const unknown = [];
  for (const n of names ?? []) {
    const key = permKey(n);
    if (key) bits.push(PermissionFlagsBits[key]);
    else unknown.push(n);
  }
  return { bits, unknown };
}

export const CHANNEL_TYPES = {
  text: ChannelType.GuildText,
  voice: ChannelType.GuildVoice,
  category: ChannelType.GuildCategory,
  announcement: ChannelType.GuildAnnouncement,
  forum: ChannelType.GuildForum,
  stage: ChannelType.GuildStageVoice,
};

// --- resolvers -----------------------------------------------------------------------------------

export async function ensureAllMembers(guild) {
  if (guild.members.cache.size < guild.memberCount) {
    await guild.members.fetch().catch(() => {});
  }
  return guild.members.cache;
}

export async function resolveMember(guild, { userId, username } = {}) {
  if (userId) {
    const id = String(userId).replace(/\D/g, '');
    if (id) {
      const m = guild.members.cache.get(id) ?? (await guild.members.fetch(id).catch(() => null));
      if (m) return m;
    }
  }
  if (username) {
    const q = String(username).toLowerCase().replace(/^@/, '');
    const coll = await ensureAllMembers(guild);
    return (
      coll.find(
        (m) =>
          m.user.username.toLowerCase() === q ||
          m.displayName.toLowerCase() === q ||
          (m.nickname && m.nickname.toLowerCase() === q),
      ) ??
      coll.find((m) => m.user.username.toLowerCase().includes(q) || m.displayName.toLowerCase().includes(q)) ??
      null
    );
  }
  return null;
}

export function resolveRole(guild, { roleId, roleName } = {}) {
  if (roleId) {
    const id = String(roleId).replace(/\D/g, '');
    const r = guild.roles.cache.get(id);
    if (r) return r;
  }
  if (roleName) {
    const q = String(roleName).toLowerCase().replace(/^@/, '');
    return guild.roles.cache.find((r) => r.name.toLowerCase() === q) ?? guild.roles.cache.find((r) => r.name.toLowerCase().includes(q)) ?? null;
  }
  return null;
}

export function resolveChannel(guild, { channelId, channelName } = {}) {
  if (channelId) {
    const id = String(channelId).replace(/\D/g, '');
    const c = guild.channels.cache.get(id);
    if (c) return c;
  }
  if (channelName) {
    const q = String(channelName).toLowerCase().replace(/^#/, '');
    return guild.channels.cache.find((c) => c.name.toLowerCase() === q) ?? guild.channels.cache.find((c) => c.name.toLowerCase().includes(q)) ?? null;
  }
  return null;
}

// Resolve a target channel from args, defaulting to the channel the command ran in when none is
// given — so "purge this channel" / "post here" work without the model naming a channel. ctx.channel
// is the invoking message's channel. Used by every channel op EXCEPT delete_channel (stays explicit).
export function resolveChannelOrCurrent(ctx, args = {}) {
  if (args.channelId || args.channelName) return resolveChannel(ctx.guild, args);
  return ctx.channel ?? null;
}

// Guard helper: resolve a member and reject protected targets in one step.
export async function targetMember(ctx, args) {
  const member = await resolveMember(ctx.guild, args);
  if (!member) return { error: `could not find that user (${args.username ?? args.userId ?? 'unknown'})` };
  if (isProtectedTarget({ config: ctx.config, guild: ctx.guild, member, botId: ctx.botId })) {
    return { error: `${member.user.username} is protected (owner/admin/self) and cannot be targeted` };
  }
  return { member };
}

// --- message payload -----------------------------------------------------------------------------

// Build a Discord message payload from text content, an optional embed, and/or media URLs. Direct
// media (image/gif/mp4 by extension) is attached as files; other links are appended to the content
// so Discord unfurls them. Returns { content?, embeds?, files? } or { error } / { empty: true }.
// Exported so the scheduler can rebuild a stored payload at send time.
export function buildMessagePayload(args) {
  const out = {};
  let content = args.content != null && String(args.content).trim() ? String(args.content) : '';

  if (Array.isArray(args.mediaUrls) && args.mediaUrls.length) {
    const files = [];
    const links = [];
    for (const u of args.mediaUrls) {
      if (typeof u !== 'string' || !u.trim()) continue;
      (MEDIA_EXT.test(u.split('?')[0]) ? files : links).push(u.trim());
    }
    if (files.length) out.files = files.slice(0, 10);
    if (links.length) content = content ? `${content}\n${links.join('\n')}` : links.join('\n');
  }

  if (content) out.content = content.slice(0, 2000);

  if (args.embed && typeof args.embed === 'object') {
    const { embed, error } = buildCustomEmbed(args.embed);
    if (error) return { error };
    out.embeds = [embed];
  }

  if (!out.content && !out.embeds && !out.files) return { empty: true };
  return out;
}
