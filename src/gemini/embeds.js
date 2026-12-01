import { EmbedBuilder } from 'discord.js';

// Discord hard limits.
const LIMITS = { title: 256, description: 4096, footer: 2048, author: 256, fieldName: 256, fieldValue: 1024, fields: 25 };

export function buildCustomEmbed(args = {}) {
  const e = new EmbedBuilder();
  let hasContent = false;

  if (args.title) {
    e.setTitle(String(args.title).slice(0, LIMITS.title));
    hasContent = true;
  }
  if (args.description) {
    e.setDescription(String(args.description).slice(0, LIMITS.description));
    hasContent = true;
  }
  // setColor accepts hex ("#5865F2"), names ("Red", "Random"), or an int — invalid input throws.
  if (args.color != null) {
    try {
      e.setColor(args.color);
    } catch {
      /* ignore a bad color */
    }
  }
  if (args.url) {
    try {
      e.setURL(String(args.url));
    } catch {
      /* ignore a bad url */
    }
  }
  if (args.authorName) {
    e.setAuthor({
      name: String(args.authorName).slice(0, LIMITS.author),
      iconURL: args.authorIconUrl || undefined,
      url: args.authorUrl || undefined,
    });
    hasContent = true;
  }
  if (args.thumbnailUrl) {
    try {
      e.setThumbnail(String(args.thumbnailUrl));
      hasContent = true;
    } catch {
      /* ignore */
    }
  }
  if (args.imageUrl) {
    try {
      e.setImage(String(args.imageUrl));
      hasContent = true;
    } catch {
      /* ignore */
    }
  }
  if (args.footerText) {
    e.setFooter({ text: String(args.footerText).slice(0, LIMITS.footer), iconURL: args.footerIconUrl || undefined });
    hasContent = true;
  }
  if (args.timestamp) e.setTimestamp();

  if (Array.isArray(args.fields) && args.fields.length) {
    const fields = args.fields.slice(0, LIMITS.fields).map((f) => ({
      name: (String(f?.name ?? '').slice(0, LIMITS.fieldName)) || '​',
      value: (String(f?.value ?? '').slice(0, LIMITS.fieldValue)) || '​',
      inline: !!f?.inline,
    }));
    e.addFields(fields);
    hasContent = true;
  }

  if (!hasContent) {
    return { error: 'embed had no content — provide at least a title, description, fields, or image' };
  }
  return { embed: e };
}

export default buildCustomEmbed;
