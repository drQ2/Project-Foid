// Channel moderation: listing, create/edit/delete, permission overwrites, pins, invites, threads,
// and message purges.

import { ChannelType } from 'discord.js';

import {
  CHANNEL_TYPES,
  permKey,
  resolveChannel,
  resolveChannelOrCurrent,
  resolveMember,
  resolveRole,
} from './resolvers.js';

async function fetchMsg(channel, messageId) {
  const id = String(messageId ?? '').replace(/\D/g, '');
  if (!id) return null;
  return channel.messages?.fetch(id).catch(() => null) ?? null;
}

export function listChannels(ctx) {
  const channels = ctx.guild.channels.cache
    .sort((a, b) => (a.rawPosition ?? 0) - (b.rawPosition ?? 0))
    .map((c) => ({ id: c.id, name: c.name, type: ChannelType[c.type] ?? c.type, parent: c.parent?.name ?? null }));
  return { success: true, channels };
}

export async function createChannel(ctx, args) {
  const type = CHANNEL_TYPES[String(args.type ?? 'text').toLowerCase()] ?? ChannelType.GuildText;
  let parent;
  if (args.categoryId || args.categoryName) {
    const cat = resolveChannel(ctx.guild, { channelId: args.categoryId, channelName: args.categoryName });
    if (cat && cat.type === ChannelType.GuildCategory) parent = cat.id;
  }
  try {
    const channel = await ctx.guild.channels.create({
      name: args.name,
      type,
      parent,
      topic: args.topic ?? undefined,
      reason: ctx.reason,
    });
    return { success: true, action: 'create_channel', channel: channel.name, channelId: channel.id };
  } catch (err) {
    return { error: `couldn't create channel: ${err.message}` };
  }
}

export async function editChannel(ctx, args) {
  const channel = resolveChannelOrCurrent(ctx, args);
  if (!channel) return { error: 'channel not found' };
  const patch = {};
  if (args.name !== undefined) patch.name = args.name;
  if (args.topic !== undefined) patch.topic = args.topic;
  if (args.nsfw !== undefined) patch.nsfw = args.nsfw;
  if (args.slowmodeSeconds !== undefined) patch.rateLimitPerUser = args.slowmodeSeconds;
  if (args.position !== undefined) patch.position = args.position;
  if (args.bitrate !== undefined) patch.bitrate = args.bitrate;
  if (args.userLimit !== undefined) patch.userLimit = args.userLimit;
  if (args.parentId || args.parentName) {
    const cat = resolveChannel(ctx.guild, { channelId: args.parentId, channelName: args.parentName });
    if (!cat) return { error: 'target category not found' };
    patch.parent = cat.id;
  }
  try {
    await channel.edit({ ...patch, reason: ctx.reason });
    return { success: true, action: 'edit_channel', channel: channel.name, channelId: channel.id };
  } catch (err) {
    return { error: `couldn't edit channel ${channel.name}: ${err.message}` };
  }
}

export async function deleteChannel(ctx, args) {
  // Deletion is irreversible — require an explicit channel, never default to the current one.
  const channel = resolveChannel(ctx.guild, args);
  if (!channel) return { error: 'channel not found (name the channel to delete; it is not assumed to be this one)' };
  const name = channel.name;
  try {
    await channel.delete(ctx.reason);
    return { success: true, action: 'delete_channel', channel: name };
  } catch (err) {
    return { error: `couldn't delete channel ${name}: ${err.message}` };
  }
}

// Set a permission overwrite for a role or member on a channel. allow/deny are arrays of permission
// names; anything not listed is left to inherit.
export async function setChannelPermission(ctx, args) {
  const channel = resolveChannelOrCurrent(ctx, args);
  if (!channel) return { error: 'channel not found' };

  let targetId;
  let targetLabel;
  if (String(args.targetType).toLowerCase() === 'member') {
    const m = await resolveMember(ctx.guild, { userId: args.targetId, username: args.targetName });
    if (!m) return { error: 'overwrite target member not found' };
    targetId = m.id;
    targetLabel = m.user.username;
  } else {
    const r = resolveRole(ctx.guild, { roleId: args.targetId, roleName: args.targetName });
    if (!r) return { error: 'overwrite target role not found' };
    targetId = r.id;
    targetLabel = r.name;
  }

  const options = {};
  for (const name of args.allow ?? []) {
    const key = permKey(name);
    if (key) options[key] = true;
  }
  for (const name of args.deny ?? []) {
    const key = permKey(name);
    if (key) options[key] = false;
  }
  if (!Object.keys(options).length) return { error: 'no valid permissions in allow/deny' };

  try {
    await channel.permissionOverwrites.edit(targetId, options, { reason: ctx.reason });
    return { success: true, action: 'set_channel_permission', channel: channel.name, target: targetLabel };
  } catch (err) {
    return { error: `couldn't set permissions on ${channel.name}: ${err.message}` };
  }
}

export async function pinMessage(ctx, args) {
  const channel = resolveChannelOrCurrent(ctx, args);
  if (!channel) return { error: 'channel not found' };
  const msg = await fetchMsg(channel, args.messageId);
  if (!msg) return { error: 'message not found in that channel' };
  try {
    await msg.pin(ctx.reason);
    return { success: true, action: 'pin_message', channel: channel.name };
  } catch (err) {
    return { error: `couldn't pin: ${err.message}` };
  }
}

export async function unpinMessage(ctx, args) {
  const channel = resolveChannelOrCurrent(ctx, args);
  if (!channel) return { error: 'channel not found' };
  const msg = await fetchMsg(channel, args.messageId);
  if (!msg) return { error: 'message not found in that channel' };
  try {
    await msg.unpin(ctx.reason);
    return { success: true, action: 'unpin_message', channel: channel.name };
  } catch (err) {
    return { error: `couldn't unpin: ${err.message}` };
  }
}

export async function createInvite(ctx, args) {
  const channel =
    resolveChannelOrCurrent(ctx, args) ??
    ctx.guild.systemChannel ??
    ctx.guild.channels.cache.find((c) => typeof c.createInvite === 'function');
  if (!channel?.createInvite) return { error: 'no channel available to create an invite from' };
  try {
    const invite = await channel.createInvite({
      maxAge: args.maxAgeSeconds ?? 0,
      maxUses: args.maxUses ?? 0,
      reason: ctx.reason,
    });
    return { success: true, action: 'create_invite', url: invite.url, channel: channel.name };
  } catch (err) {
    return { error: `couldn't create invite: ${err.message}` };
  }
}

export async function createThread(ctx, args) {
  const channel = resolveChannelOrCurrent(ctx, args);
  if (!channel?.threads?.create) return { error: 'that channel cannot hold threads' };
  try {
    const thread = await channel.threads.create({ name: args.name, reason: ctx.reason });
    return { success: true, action: 'create_thread', thread: thread.name, threadId: thread.id };
  } catch (err) {
    return { error: `couldn't create thread: ${err.message}` };
  }
}

export async function purgeMessages(ctx, args) {
  const channel = resolveChannelOrCurrent(ctx, args);
  if (!channel) return { error: 'channel not found' };
  if (typeof channel.bulkDelete !== 'function') return { error: 'cannot purge that channel type' };
  const count = Math.min(Math.max(1, Number(args.count) || 0), 100);
  try {
    const deleted = await channel.bulkDelete(count, true);
    return { success: true, action: 'purge_messages', channel: channel.name, deleted: deleted.size };
  } catch (err) {
    return { error: `couldn't purge ${channel.name}: ${err.message}` };
  }
}
