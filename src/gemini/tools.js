// Gemini function-calling declarations. These tell the model WHICH tools exist and
// WHEN to use them; execution lives in handlers/toolDispatcher.js. Toggle-aware
// builder so disabled features (image gen, stickers, media) don't get offered.

import { Type } from '@google/genai';

export function buildToolDeclarations(config, { moods = null } = {}) {
  const decls = [];

  // switch_mood — only when the mood system is on and moods were provided.
  if (config.moods?.enabled !== false && moods?.length) {
    const list = moods.map((m) => `"${m.id}" (${m.name}: ${m.description})`).join('; ');
    decls.push({
      name: 'switch_mood',
      description:
        'Change your CURRENT MOOD on your own initiative when your feelings genuinely shift. Your ' +
        'mood colors your vibe. Available moods: ' +
        `${list}. (If your mood is locked — e.g. right after a divorce — this is ignored until it wears off.)`,
      parameters: {
        type: Type.OBJECT,
        properties: {
          mood: { type: Type.STRING, enum: moods.map((m) => m.id), description: 'The mood id to switch to.' },
          reason: { type: Type.STRING, description: 'Why your mood is shifting.' },
        },
        required: ['mood', 'reason'],
      },
    });
  }

  decls.push({
    name: 'get_chat_history',
    description:
      'Fetch recent messages live from Discord when the cached conversation is not enough context. ' +
      'Defaults to the CURRENT channel, or pass channelId/channelName to read another channel. ' +
      'Returns author, content and timestamps; messages carrying files also list their attachments ' +
      '(filename/type/size) + messageId, so you can follow up with read_attachment to read one. ' +
      'Use sparingly, only when you genuinely need older context.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        limit: {
          type: Type.NUMBER,
          description: `How many recent messages to fetch (max ${config.memory.historyToolMaxFetch}).`,
        },
        beforeMessageId: {
          type: Type.STRING,
          description: 'Optional: only fetch messages older than this message id.',
        },
        channelId: {
          type: Type.STRING,
          description: 'Optional: fetch from this channel id instead of the current one.',
        },
        channelName: {
          type: Type.STRING,
          description: 'Optional: fetch from this channel by name instead of the current one.',
        },
      },
      required: ['limit'],
    },
  });

  // read_attachment — on-demand file reading (files on the CURRENT message are auto-readable).
  if (config.documents?.enabled !== false) {
    decls.push({
      name: 'read_attachment',
      description:
        'READ a file someone shared in chat — pdf, text/markdown, code, csv/json, logs, or an audio ' +
        'file — so you can actually discuss its contents. Files attached to the CURRENT message are ' +
        'already readable in your context; use this for files from EARLIER messages: pass the ' +
        'messageId (get_chat_history lists attachments + messageIds) and/or a filename to search ' +
        'recent messages for. With no arguments it reads the most recently shared file in the ' +
        'channel. NEVER claim you can\'t open files without trying this first.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          messageId: {
            type: Type.STRING,
            description: 'The id of the message carrying the file (from get_chat_history).',
          },
          filename: {
            type: Type.STRING,
            description: 'Full or partial file name to search recent messages for (case-insensitive).',
          },
          channelId: {
            type: Type.STRING,
            description: 'Optional: look in this channel id instead of the current one.',
          },
          channelName: {
            type: Type.STRING,
            description: 'Optional: look in this channel by name instead of the current one.',
          },
        },
        required: [],
      },
    });
  }

  if (config.behavior?.customEmbeds !== false) {
    decls.push({
      name: 'send_embed',
      description:
        'Post a rich Discord EMBED — a formatted card with an optional title, description (markdown), ' +
        'color, fields, images, author, and footer. Use it when the user asks for an "embed", an ' +
        'announcement, rules, a formatted list, a profile/info card, etc. By default it posts in the ' +
        'CURRENT channel; a server admin can target another channel with channelName/channelId. You ' +
        'can still also write a normal text reply alongside it.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING, description: 'Embed title (≤256 chars).' },
          description: { type: Type.STRING, description: 'Main body; supports markdown (≤4096 chars).' },
          color: { type: Type.STRING, description: 'Accent color — hex like "#5865F2", or a name like "Red"/"Random".' },
          url: { type: Type.STRING, description: 'Makes the title a clickable link.' },
          authorName: { type: Type.STRING, description: 'Small author line above the title.' },
          authorIconUrl: { type: Type.STRING, description: 'Icon next to the author name.' },
          authorUrl: { type: Type.STRING, description: 'Link for the author name.' },
          thumbnailUrl: { type: Type.STRING, description: 'Small image in the top-right.' },
          imageUrl: { type: Type.STRING, description: 'Large image at the bottom.' },
          footerText: { type: Type.STRING, description: 'Footer line (≤2048 chars).' },
          footerIconUrl: { type: Type.STRING, description: 'Icon next to the footer.' },
          timestamp: { type: Type.BOOLEAN, description: 'Add the current time to the footer.' },
          fields: {
            type: Type.ARRAY,
            description: 'Up to 25 name/value fields (inline = sit side-by-side).',
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING, description: 'Field heading (≤256).' },
                value: { type: Type.STRING, description: 'Field body, markdown (≤1024).' },
                inline: { type: Type.BOOLEAN, description: 'Place beside other inline fields.' },
              },
              required: ['name', 'value'],
            },
          },
          channelId: { type: Type.STRING, description: 'Admin-only: post into this channel id instead of here.' },
          channelName: { type: Type.STRING, description: 'Admin-only: post into this channel by name instead of here.' },
        },
      },
    });
  }

  if (config.webSearch?.enabled) {
    decls.push({
      name: 'web_search',
      description:
        'Search the LIVE web for current or real-world information — news, recent events, facts, ' +
        'prices, sports scores, release dates, "what is X", anything you might not know or that may ' +
        'have changed since your training. Returns a concise grounded answer plus source links. Use ' +
        'it whenever the user asks about something current or factual and you are not certain.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: { type: Type.STRING, description: 'What to search the web for.' },
        },
        required: ['query'],
      },
    });
  }

  if (config.media?.maxSavedItems > 0) {
    decls.push({
      name: 'save_media',
      description:
        'Save a gif or meme to your personal memory so you can re-post it later. Use this on your own initiative when you see something worth keeping. Provide descriptive tags so you can find it again. ' +
        'IMPORTANT: for the url, use the EXACT url given to you in the message context ("exact url(s) of the media the user just shared") — never guess, invent, or reuse an old url, or the save will be broken.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          url: { type: Type.STRING, description: 'Direct URL of the gif/image to save.' },
          type: { type: Type.STRING, description: 'Kind of media, e.g. "gif" or "meme".' },
          tags: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Searchable keywords describing the media.',
          },
          note: { type: Type.STRING, description: 'A short note on why/when to use it.' },
        },
        required: ['url'],
      },
    });

    decls.push({
      name: 'search_saved_media',
      description:
        'Look through your saved gifs/memes. Leave the query empty to browse EVERYTHING you have saved (use this to answer "do you have any saved media?"). Returns matching items with ids, tags and notes. To actually SEND one, follow up with post_saved_media.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: { type: Type.STRING, description: 'Keywords to match tags/notes. Empty = list all saved media.' },
        },
      },
    });

    decls.push({
      name: 'post_saved_media',
      description:
        'Actually send one of your saved gifs/memes into the chat. Give a keyword query to pick a fitting one, or leave it empty to send your most relevant saved item. The media is attached/embedded for you — do NOT also paste the url yourself. Use this whenever someone asks you to send a saved gif/meme.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: { type: Type.STRING, description: 'Keywords to pick which saved item to send. Empty = best/most-used.' },
        },
      },
    });
  }

  if (config.imageGeneration?.enabled) {
    decls.push({
      name: 'generate_image',
      description:
        'Create OR edit an image and post it. Use when the user explicitly asks you to draw / make ' +
        '/ generate a picture, OR to edit / transform / restyle an existing image (e.g. "recreate ' +
        'my pfp but make it a girl", "edit this photo to look like winter", "add sunglasses"). To ' +
        'EDIT an image already in the conversation (one the user shared, or their profile picture ' +
        'if they reference their pfp), set editSharedImage=true. Do NOT use this just to react to a ' +
        'gif/image someone shared, or when they only ask whether you can see something.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          prompt: {
            type: Type.STRING,
            description:
              'What to create, or for an edit, the change to make (e.g. "make this a girl", "anime style").',
          },
          editSharedImage: {
            type: Type.BOOLEAN,
            description:
              'Set true to EDIT/transform an image already in the conversation (the user\'s shared image, or their profile picture if they reference their pfp) instead of creating from scratch. Only true when such an image actually exists.',
          },
          aspectRatio: {
            type: Type.STRING,
            description: 'Optional aspect ratio, e.g. "1:1", "16:9", "9:16".',
          },
        },
        required: ['prompt'],
      },
    });
  }

  if (config.affection?.enabled) {
    decls.push({
      name: 'adjust_affection',
      description:
        'Nudge how you feel about a user up or down based on how this interaction went. Positive delta = they pleased you; negative = they annoyed you. The change is clamped automatically.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          userId: { type: Type.STRING, description: 'The Discord user id to adjust.' },
          delta: { type: Type.NUMBER, description: 'How much to change affection by (can be negative).' },
          reason: { type: Type.STRING, description: 'Short reason for the change.' },
        },
        required: ['userId', 'delta', 'reason'],
      },
    });

    if (config.affection?.firstImpression?.enabled) {
      decls.push({
        name: 'set_first_impression',
        description:
          'Only available while forming a first impression of a NEW user. Set their starting affection baseline based on these opening messages.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            userId: { type: Type.STRING, description: 'The Discord user id.' },
            baseline: { type: Type.NUMBER, description: 'Starting affection value for this person.' },
            reason: { type: Type.STRING, description: 'Why you formed this impression.' },
          },
          required: ['userId', 'baseline', 'reason'],
        },
      });
    }
  }

  // view_images — DeepSeek mode only: the text model can't see, so "looking" is an explicit choice
  // (Gemini describes the held-back visuals on demand). On the pure-Gemini path images are attached
  // natively and this tool isn't needed.
  if (config.vision?.enabled && config.deepseek?.enabled) {
    decls.push({
      name: 'view_images',
      description:
        'LOOK at the visuals in this conversation — images, gifs, stickers, or custom emojis that ' +
        'were shared but that you have NOT seen yet (context notes tell you when there are some). ' +
        'Call it when what the media shows actually matters for your reply: someone asks about it, ' +
        'shares something and expects a reaction, or references its contents. Do NOT call it for ' +
        'plain text messages or decorative emojis you have no reason to inspect. Returns a text ' +
        'description of each pending visual.',
      parameters: { type: Type.OBJECT, properties: {} },
    });
  }

  if (config.vision?.enabled) {
    decls.push({
      name: 'fetch_pfp',
      description:
        "Fetch a specific user's profile picture so you can SEE it or EDIT it — use this when " +
        "someone asks about or wants you to edit SOMEONE ELSE's pfp (e.g. \"edit John's pfp to " +
        'look like a cat", "what does Sarah\'s pfp look like"). Give the user\'s id when you have ' +
        'it (from a <@id> mention or the listed mentioned users), otherwise their name. The image ' +
        'then becomes visible to you and available to edit via generate_image (editSharedImage=true).',
      parameters: {
        type: Type.OBJECT,
        properties: {
          userId: { type: Type.STRING, description: 'The target user id, if known (preferred).' },
          username: { type: Type.STRING, description: 'The target user name, if no id is available.' },
        },
      },
    });
  }

  if (config.artifacts?.enabled) {
    decls.push({
      name: 'remember_about_user',
      description:
        'Save a durable note ("artifact") about a user — a fact worth remembering across future ' +
        'conversations: their real name, interests, job, preferences, something meaningful that ' +
        'happened to them, an inside joke, etc. Use it on your own initiative whenever you learn ' +
        'something you would genuinely want to recall later. Keep each note short and factual; ' +
        'do not save trivia or things already in your remembered notes.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          userId: { type: Type.STRING, description: 'The Discord user id the note is about.' },
          info: { type: Type.STRING, description: 'The note to remember, short and factual.' },
          category: {
            type: Type.STRING,
            description: 'Optional one-word label, e.g. "name", "job", "interest", "event".',
          },
        },
        required: ['userId', 'info'],
      },
    });
  }

  decls.push({
    name: 'block_user',
    description:
      'Block a user so you ignore them entirely from now on. Use this ONLY for genuinely abusive, ' +
      'hateful, harassing, or seriously hostile behavior — NOT for mild rudeness, a bad joke, or ' +
      'someone you just dislike (lower their affection for that). High bar. Give the user id (from ' +
      'a <@id> mention / the mentioned-users list) or their name.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        userId: { type: Type.STRING, description: 'Target user id (preferred).' },
        username: { type: Type.STRING, description: 'Target user name, if no id.' },
        reason: { type: Type.STRING, description: 'Why you are blocking them.' },
      },
      required: ['reason'],
    },
  });

  decls.push({
    name: 'unblock_user',
    description:
      'Unblock a previously blocked user — for example if you decide to forgive them, or someone ' +
      'relays a sincere apology on their behalf and you accept it. Entirely your call. Give the ' +
      'user id or their name.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        userId: { type: Type.STRING, description: 'Target user id (preferred).' },
        username: { type: Type.STRING, description: 'Target user name, if no id.' },
        reason: { type: Type.STRING, description: 'Why you are unblocking them.' },
      },
    },
  });

  if (config.voice?.enabled) {
    decls.push({
      name: 'join_vc',
      description:
        'Join a voice channel to talk out loud with people. Joins the voice channel the given user ' +
        'is currently in — default is the person you are talking to. They must already be in a VC. ' +
        'Use when someone invites you to voice / asks you to hop in the call.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          userId: { type: Type.STRING, description: 'Whose VC to join (id). Defaults to the current speaker.' },
          username: { type: Type.STRING, description: 'Whose VC to join (name), if no id.' },
        },
      },
    });
    decls.push({
      name: 'leave_vc',
      description: 'Leave the voice channel you are currently in.',
      parameters: { type: Type.OBJECT, properties: {} },
    });
  }

  if (config.behavior?.reactions !== false) {
    decls.push({
      name: 'react_to_message',
      description:
        'Add an emoji reaction to a message. Use a normal unicode emoji (😂, 🔥, ❤️, 💀) or one of ' +
        "this server's custom emojis written exactly as <:name:id> from the emoji list. By default " +
        'reacts to the message you are replying to; pass messageId to react to a different message. ' +
        'React when it adds something — agreement, a laugh, a vibe — not on every message.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          emoji: { type: Type.STRING, description: 'A unicode emoji, or a server emoji as <:name:id>.' },
          messageId: { type: Type.STRING, description: 'Optional message id to react to (defaults to the current message).' },
        },
        required: ['emoji'],
      },
    });
  }

  if (config.behavior?.emojis?.useStickers) {
    decls.push({
      name: 'send_sticker',
      description:
        'Send one of this server\'s stickers (stickers cannot be typed inline). Use the sticker id from the available-stickers list provided to you.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          stickerId: { type: Type.STRING, description: 'Id of a server sticker to send.' },
        },
        required: ['stickerId'],
      },
    });
  }

  return decls;
}

export default buildToolDeclarations;
