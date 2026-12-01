// Server (guild) settings + custom emoji management.

export async function setServerName(ctx, args) {
  if (!args.name) return { error: 'a name is required' };
  try {
    await ctx.guild.setName(String(args.name).slice(0, 100), ctx.reason);
    return { success: true, action: 'set_server_name', name: ctx.guild.name };
  } catch (err) {
    return { error: `couldn't rename the server: ${err.message}` };
  }
}

export async function setServerIcon(ctx, args) {
  if (!args.imageUrl) return { error: 'an imageUrl is required' };
  try {
    await ctx.guild.setIcon(args.imageUrl, ctx.reason);
    return { success: true, action: 'set_server_icon' };
  } catch (err) {
    return { error: `couldn't set the server icon: ${err.message}` };
  }
}

export async function createEmoji(ctx, args) {
  if (!args.name || !args.imageUrl) return { error: 'name and imageUrl are required' };
  try {
    const emoji = await ctx.guild.emojis.create({ attachment: args.imageUrl, name: args.name, reason: ctx.reason });
    return { success: true, action: 'create_emoji', emoji: emoji.name, emojiId: emoji.id };
  } catch (err) {
    return { error: `couldn't create emoji: ${err.message}` };
  }
}

export async function deleteEmoji(ctx, args) {
  const id = String(args.emojiId ?? '').replace(/\D/g, '');
  const emoji =
    (id && ctx.guild.emojis.cache.get(id)) ||
    ctx.guild.emojis.cache.find((e) => e.name?.toLowerCase() === String(args.emojiName ?? '').toLowerCase());
  if (!emoji) return { error: 'emoji not found' };
  const nm = emoji.name;
  try {
    await emoji.delete(ctx.reason);
    return { success: true, action: 'delete_emoji', emoji: nm };
  } catch (err) {
    return { error: `couldn't delete emoji ${nm}: ${err.message}` };
  }
}
