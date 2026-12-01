// Member moderation: listing, ban/kick/timeout/nick, voice control, and bulk rename.

import { isProtectedTarget } from '../guard.js';
import { ensureAllMembers, resolveMember, resolveChannelOrCurrent, targetMember } from './resolvers.js';

// Paginated so big servers (200+) don't dump everyone at once — the model asks for one page at a
// time and gets each member's roles (highest first), so it can act without guessing who has what.
export async function listMembers(ctx, { query, page = 1, pageSize = 25, excludeBots = false } = {}) {
  const coll = await ensureAllMembers(ctx.guild);
  let arr = [...coll.values()];
  if (excludeBots) arr = arr.filter((m) => !m.user.bot);
  if (query) {
    const q = String(query).toLowerCase();
    arr = arr.filter((m) => m.user.username.toLowerCase().includes(q) || m.displayName.toLowerCase().includes(q));
  }
  arr.sort((a, b) => a.displayName.localeCompare(b.displayName));

  const total = arr.length;
  const size = Math.min(Math.max(1, Math.floor(pageSize) || 25), 50);
  const pageCount = Math.max(1, Math.ceil(total / size));
  const p = Math.min(Math.max(1, Math.floor(page) || 1), pageCount);
  const start = (p - 1) * size;

  const members = arr.slice(start, start + size).map((m) => ({
    id: m.id,
    username: m.user.username,
    displayName: m.displayName,
    isBot: m.user.bot,
    isOwner: m.id === ctx.guild.ownerId,
    roles: m.roles.cache
      .filter((r) => r.id !== ctx.guild.id)
      .sort((a, b) => b.position - a.position)
      .map((r) => r.name),
  }));

  return { success: true, total, page: p, pageCount, pageSize: size, shown: members.length, members };
}

export async function banMember(ctx, args) {
  const t = await targetMember(ctx, args);
  if (t.error) return t;
  try {
    const seconds = args.deleteMessageDays ? Math.min(7, Number(args.deleteMessageDays)) * 86400 : 0;
    await ctx.guild.bans.create(t.member.id, { reason: args.reason ?? ctx.reason, deleteMessageSeconds: seconds });
    return { success: true, action: 'ban', user: t.member.user.username, id: t.member.id };
  } catch (err) {
    return { error: `couldn't ban ${t.member.user.username}: ${err.message}` };
  }
}

export async function unbanMember(ctx, args) {
  const id = String(args.userId ?? '').replace(/\D/g, '');
  if (!id) return { error: 'a userId is required to unban' };
  try {
    await ctx.guild.bans.remove(id, args.reason ?? ctx.reason);
    return { success: true, action: 'unban', id };
  } catch (err) {
    return { error: `couldn't unban ${id}: ${err.message}` };
  }
}

export async function kickMember(ctx, args) {
  const t = await targetMember(ctx, args);
  if (t.error) return t;
  try {
    await t.member.kick(args.reason ?? ctx.reason);
    return { success: true, action: 'kick', user: t.member.user.username, id: t.member.id };
  } catch (err) {
    return { error: `couldn't kick ${t.member.user.username}: ${err.message}` };
  }
}

export async function timeoutMember(ctx, args) {
  const t = await targetMember(ctx, args);
  if (t.error) return t;
  const minutes = Number(args.durationMinutes);
  if (!minutes || minutes <= 0) return { error: 'durationMinutes must be a positive number' };
  const ms = Math.min(minutes, 40320) * 60_000; // Discord cap is 28 days
  try {
    await t.member.timeout(ms, args.reason ?? ctx.reason);
    return { success: true, action: 'timeout', user: t.member.user.username, id: t.member.id, minutes };
  } catch (err) {
    return { error: `couldn't timeout ${t.member.user.username}: ${err.message}` };
  }
}

export async function removeTimeout(ctx, args) {
  const t = await targetMember(ctx, args);
  if (t.error) return t;
  try {
    await t.member.timeout(null, args.reason ?? ctx.reason);
    return { success: true, action: 'remove_timeout', user: t.member.user.username, id: t.member.id };
  } catch (err) {
    return { error: `couldn't remove timeout for ${t.member.user.username}: ${err.message}` };
  }
}

export async function setNickname(ctx, args) {
  const t = await targetMember(ctx, args);
  if (t.error) return t;
  try {
    await t.member.setNickname(args.nickname ?? null, ctx.reason);
    return { success: true, action: 'set_nickname', user: t.member.user.username, nickname: args.nickname ?? '(cleared)' };
  } catch (err) {
    return { error: `couldn't set nickname for ${t.member.user.username}: ${err.message}` };
  }
}

// --- voice control ---

export async function moveMemberVoice(ctx, args) {
  const t = await targetMember(ctx, args);
  if (t.error) return t;
  if (!t.member.voice?.channelId) return { error: `${t.member.user.username} is not in a voice channel` };
  let channel = null;
  if (args.channelId || args.channelName) {
    channel = resolveChannelOrCurrent(ctx, args);
    if (!channel) return { error: 'target voice channel not found' };
  }
  try {
    await t.member.voice.setChannel(channel, ctx.reason);
    return {
      success: true,
      action: channel ? 'move_member_voice' : 'disconnect_member',
      user: t.member.user.username,
      channel: channel?.name ?? null,
    };
  } catch (err) {
    return { error: `couldn't move ${t.member.user.username}: ${err.message}` };
  }
}

export async function setVoiceState(ctx, args) {
  const t = await targetMember(ctx, args);
  if (t.error) return t;
  if (!t.member.voice?.channelId) return { error: `${t.member.user.username} is not in a voice channel` };
  try {
    if (args.mute !== undefined) await t.member.voice.setMute(!!args.mute, ctx.reason);
    if (args.deaf !== undefined) await t.member.voice.setDeaf(!!args.deaf, ctx.reason);
    return { success: true, action: 'set_voice_state', user: t.member.user.username, mute: args.mute, deaf: args.deaf };
  } catch (err) {
    return { error: `couldn't update voice state for ${t.member.user.username}: ${err.message}` };
  }
}

// --- bulk nickname rename ---

// Count/collect who a bulk rename would touch (protected members + optionally bots are skipped).
export async function bulkRenameTargets(ctx, { includeBots = false } = {}) {
  const coll = await ensureAllMembers(ctx.guild);
  const members = coll.filter(
    (m) =>
      (includeBots || !m.user.bot) &&
      !isProtectedTarget({ config: ctx.config, guild: ctx.guild, member: m, botId: ctx.botId }),
  );
  return { count: members.size, members };
}

// Rename every collected member. `pattern` supports {n} (a running counter from `start`) and {name}
// (their username), e.g. pattern "{n}" start 1 numbers everyone 1..N.
export async function applyBulkRename(ctx, { members, pattern = '{n}', start = 1 }) {
  let n = Number(start) || 1;
  let ok = 0;
  let failed = 0;
  for (const m of members.values()) {
    const nick = String(pattern).replaceAll('{n}', String(n)).replaceAll('{name}', m.user.username).slice(0, 32);
    try {
      await m.setNickname(nick, ctx.reason);
      ok++;
    } catch {
      failed++;
    }
    n++;
  }
  return { success: true, action: 'rename_members_bulk', renamed: ok, failed };
}
