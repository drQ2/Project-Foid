// Server emoji + sticker awareness. Builds the per-turn context block listing what the
// bot can use, and cleans malformed custom-emoji tags out of outgoing text.

export class EmojiService {
  constructor(config) {
    this.config = config.behavior.emojis;
  }

  // Build the system-context section describing available emojis/stickers. Returns ''
  // when both features are disabled.
  buildContext(guild) {
    if (!guild) return '';
    const lines = [];

    if (this.config.useServerEmojis) {
      const emojis = [...guild.emojis.cache.values()];
      if (emojis.length) {
        lines.push('# Available server emojis');
        lines.push(
          'Write any of these inline in your message text, exactly as shown, to use them:',
        );
        for (const e of emojis) {
          const tag = e.animated ? `<a:${e.name}:${e.id}>` : `<:${e.name}:${e.id}>`;
          lines.push(`- :${e.name}: -> ${tag}${e.animated ? ' (animated)' : ''}`);
        }
      }
    }

    if (this.config.useStickers) {
      // Only stickers the guild can actually USE — `available: false` ones (slots lost with a
      // dropped boost tier) are rejected by Discord with 50081 "Cannot use this sticker".
      const stickers = [...guild.stickers.cache.values()].filter((s) => s.available !== false);
      if (stickers.length) {
        lines.push('');
        lines.push('# Available stickers');
        lines.push('Send one with the send_sticker tool (stickers can\'t be typed inline):');
        for (const s of stickers) {
          lines.push(`- "${s.name}" (id: ${s.id})${s.description ? ` — ${s.description}` : ''}`);
        }
      }
    }

    if (this.config.maxPerMessage != null) {
      lines.push('');
      lines.push(`Use at most ${this.config.maxPerMessage} emojis per message.`);
    }

    return lines.join('\n');
  }

  // Strip custom-emoji tags that don't reference a real server emoji id, so we never
  // post broken <:foo:0> garbage the model may have hallucinated.
  clean(text, guild) {
    if (!text || !guild) return text;
    return text.replace(/<a?:(\w+):(\d+)>/g, (match, _name, id) =>
      guild.emojis.cache.has(id) ? match : '',
    );
  }

  resolveSticker(guild, stickerId) {
    return guild?.stickers?.cache?.get(stickerId) ?? null;
  }
}

export default EmojiService;
