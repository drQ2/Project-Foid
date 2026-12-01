// Shared helpers for prefix commands.

export { classifyArgs, resolveUser } from './_args.js';

// Primary brand color — Discord dark-theme background, so embeds blend seamlessly into the client.
export const BRAND_COLOR = 0x2b2d31;

export function reply(message, payload) {
  if (typeof payload === 'string') return message.reply({ content: payload, allowedMentions: { repliedUser: false } });
  return message.reply({ ...payload, allowedMentions: { repliedUser: false } });
}
