// Live messaging: post to a channel, or DM a member (text / embed / media, via buildMessagePayload).

import { buildMessagePayload, resolveChannelOrCurrent, resolveMember } from './resolvers.js';

export async function sendChannelMessage(ctx, args) {
  const channel = resolveChannelOrCurrent(ctx, args);
  if (!channel) return { error: 'channel not found' };
  if (typeof channel.send !== 'function') return { error: 'that channel cannot receive messages' };
  const payload = buildMessagePayload(args);
  if (payload.error) return payload;
  if (payload.empty) return { error: 'provide content and/or an embed to send' };
  try {
    await channel.send({ ...payload, allowedMentions: args.allowMentions ? undefined : { parse: [] } });
    return { success: true, action: 'send_channel_message', channel: channel.name, withEmbed: !!payload.embeds };
  } catch (err) {
    return { error: `couldn't send to ${channel.name}: ${err.message}` };
  }
}

export async function sendDirectMessage(ctx, args) {
  const m = await resolveMember(ctx.guild, args);
  if (!m) return { error: 'could not find that user to DM' };
  const payload = buildMessagePayload(args);
  if (payload.error) return payload;
  if (payload.empty) return { error: 'provide content and/or an embed to DM' };
  try {
    await m.user.send(payload);
    return { success: true, action: 'send_dm', user: m.user.username, withEmbed: !!payload.embeds };
  } catch (err) {
    return { error: `couldn't DM ${m.user.username} (they may have DMs closed): ${err.message}` };
  }
}
