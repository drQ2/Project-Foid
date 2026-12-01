// Function-calling declarations for the agentic moderation toolset. These are only ever shown to the
// model when (a) moderation.enabled is true AND (b) the requesting user is authorized (see guard.js
// + messageCreate). Execution lives in runner.js / actions.js.

import { Type } from '@google/genai';

// userId vs username: every member-targeting tool accepts either. Prefer userId (from a <@id>
// mention or list_members); fall back to username for natural-language targets like "John".
const userTarget = {
  userId: { type: Type.STRING, description: 'Target Discord user id (preferred — from a mention or list_members).' },
  username: { type: Type.STRING, description: 'Target user name, if no id is known (resolved by search).' },
};
const roleTarget = {
  roleId: { type: Type.STRING, description: 'Target role id (preferred).' },
  roleName: { type: Type.STRING, description: 'Target role name, if no id is known.' },
};
const channelTarget = {
  channelId: { type: Type.STRING, description: 'Target channel id (preferred).' },
  channelName: { type: Type.STRING, description: 'Target channel name, if no id is known.' },
};

// Optional rich-embed payload shared by send_dm / send_channel_message (same fields as send_embed).
const embedParam = {
  type: Type.OBJECT,
  description: 'Optional rich embed (a formatted card) to include alongside or instead of the text.',
  properties: {
    title: { type: Type.STRING, description: 'Embed title (≤256 chars).' },
    description: { type: Type.STRING, description: 'Body; supports markdown (≤4096 chars).' },
    color: { type: Type.STRING, description: 'Hex like "#5865F2", or a name like "Red"/"Random".' },
    url: { type: Type.STRING, description: 'Makes the title a clickable link.' },
    authorName: { type: Type.STRING },
    authorIconUrl: { type: Type.STRING },
    authorUrl: { type: Type.STRING },
    thumbnailUrl: { type: Type.STRING, description: 'Small image top-right.' },
    imageUrl: { type: Type.STRING, description: 'Large image at the bottom.' },
    footerText: { type: Type.STRING },
    footerIconUrl: { type: Type.STRING },
    timestamp: { type: Type.BOOLEAN, description: 'Add the current time to the footer.' },
    fields: {
      type: Type.ARRAY,
      description: 'Up to 25 name/value fields (inline = side-by-side).',
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          value: { type: Type.STRING },
          inline: { type: Type.BOOLEAN },
        },
        required: ['name', 'value'],
      },
    },
  },
};

// Optional image/gif/video URLs to attach, shared by send_dm / send_channel_message / schedule.
const mediaUrlsParam = {
  type: Type.ARRAY,
  items: { type: Type.STRING },
  description: 'Optional image/gif/video URLs. Direct media is attached; tenor/giphy page links are unfurled.',
};

export function buildModerationTools(config = {}) {
  return [
    // --- read / resolve ---
    {
      name: 'list_members',
      description:
        'List server members WITH each one\'s roles (highest first), paginated — big servers have ' +
        'hundreds, so you fetch one page at a time. Returns total + pageCount so you know how many ' +
        'pages exist and can request the next. Optionally filter by a name query and/or exclude bots.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: { type: Type.STRING, description: 'Optional name substring to filter by.' },
          excludeBots: { type: Type.BOOLEAN, description: 'Exclude bot accounts from the results.' },
          page: { type: Type.NUMBER, description: 'Which page to fetch (1-based, default 1).' },
          pageSize: { type: Type.NUMBER, description: 'Members per page (default 25, max 50).' },
        },
      },
    },
    {
      name: 'list_roles',
      description: 'List all server roles with their ids, positions and member counts.',
      parameters: { type: Type.OBJECT, properties: {} },
    },
    {
      name: 'list_channels',
      description: 'List all server channels with their ids, types and parent categories.',
      parameters: { type: Type.OBJECT, properties: {} },
    },

    // --- member moderation ---
    {
      name: 'ban_member',
      description: 'Ban a member from the server. Reversible via unban_member.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          ...userTarget,
          reason: { type: Type.STRING, description: 'Audit-log reason for the ban.' },
          deleteMessageDays: { type: Type.NUMBER, description: 'Optional: delete this many days (0-7) of their recent messages.' },
        },
      },
    },
    {
      name: 'unban_member',
      description: 'Lift a ban. Requires the user id (they are not in the server to search by name).',
      parameters: {
        type: Type.OBJECT,
        properties: { userId: { type: Type.STRING, description: 'The banned user id.' }, reason: { type: Type.STRING } },
        required: ['userId'],
      },
    },
    {
      name: 'kick_member',
      description: 'Kick (remove) a member. They can rejoin with a new invite.',
      parameters: { type: Type.OBJECT, properties: { ...userTarget, reason: { type: Type.STRING } } },
    },
    {
      name: 'timeout_member',
      description: 'Time a member out (mute) for a duration in minutes (max 40320 = 28 days).',
      parameters: {
        type: Type.OBJECT,
        properties: { ...userTarget, durationMinutes: { type: Type.NUMBER, description: 'Timeout length in minutes.' }, reason: { type: Type.STRING } },
        required: ['durationMinutes'],
      },
    },
    {
      name: 'remove_timeout',
      description: 'Clear an active timeout on a member.',
      parameters: { type: Type.OBJECT, properties: { ...userTarget, reason: { type: Type.STRING } } },
    },
    {
      name: 'set_nickname',
      description: "Set or clear a member's server nickname (omit nickname to clear it).",
      parameters: { type: Type.OBJECT, properties: { ...userTarget, nickname: { type: Type.STRING, description: 'New nickname; omit to reset.' } } },
    },

    // --- roles ---
    {
      name: 'create_role',
      description:
        'Create a new role. permissions is an array of Discord permission names (e.g. "SendMessages", "ManageMessages", "KickMembers"). Returns the new roleId for use in later steps.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING, description: 'Role name.' },
          color: { type: Type.STRING, description: 'Optional hex color, e.g. "#5865F2".' },
          hoist: { type: Type.BOOLEAN, description: 'Show role members separately in the sidebar.' },
          mentionable: { type: Type.BOOLEAN, description: 'Allow anyone to @mention this role.' },
          permissions: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Permission names to grant.' },
        },
        required: ['name'],
      },
    },
    {
      name: 'edit_role',
      description: 'Edit a role: rename, recolor, toggle hoist/mentionable, and/or REPLACE its permission set (permissions overwrites the whole set).',
      parameters: {
        type: Type.OBJECT,
        properties: {
          ...roleTarget,
          name: { type: Type.STRING },
          color: { type: Type.STRING },
          hoist: { type: Type.BOOLEAN },
          mentionable: { type: Type.BOOLEAN },
          permissions: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Permission names; replaces the role\'s current permissions.' },
        },
      },
    },
    {
      name: 'delete_role',
      description: 'Delete a role. Irreversible — requires admin confirmation before it runs.',
      parameters: { type: Type.OBJECT, properties: { ...roleTarget } },
    },
    {
      name: 'assign_role',
      description: 'Give a role to a single member.',
      parameters: { type: Type.OBJECT, properties: { ...roleTarget, ...userTarget } },
    },
    {
      name: 'remove_role',
      description: 'Remove a role from a single member.',
      parameters: { type: Type.OBJECT, properties: { ...roleTarget, ...userTarget } },
    },
    {
      name: 'assign_role_bulk',
      description:
        'Give a role to EVERYONE in the server at once (e.g. "assign @members to everyone"). Bots are excluded by default. Server-wide — requires admin confirmation before it runs.',
      parameters: {
        type: Type.OBJECT,
        properties: { ...roleTarget, includeBots: { type: Type.BOOLEAN, description: 'Include bot accounts too (default false).' } },
      },
    },
    {
      name: 'remove_role_bulk',
      description: 'Remove a role from everyone who currently has it. Server-wide — requires admin confirmation before it runs.',
      parameters: {
        type: Type.OBJECT,
        properties: { ...roleTarget, includeBots: { type: Type.BOOLEAN, description: 'Include bot accounts too (default false).' } },
      },
    },

    // --- channels ---
    {
      name: 'create_channel',
      description:
        'Create a channel. type is one of text|voice|category|announcement|forum|stage (default text). Optionally place it under a category. Returns the new channelId for use in later steps (e.g. posting into it).',
      parameters: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING, description: 'Channel name.' },
          type: { type: Type.STRING, description: 'text|voice|category|announcement|forum|stage.' },
          topic: { type: Type.STRING, description: 'Optional channel topic/description.' },
          categoryId: { type: Type.STRING, description: 'Optional parent category id.' },
          categoryName: { type: Type.STRING, description: 'Optional parent category name.' },
        },
        required: ['name'],
      },
    },
    {
      name: 'edit_channel',
      description: 'Edit a channel: rename, set topic, toggle nsfw, set slowmode, move it under a category, reorder it, or set voice bitrate/user-limit.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          ...channelTarget,
          name: { type: Type.STRING },
          topic: { type: Type.STRING },
          nsfw: { type: Type.BOOLEAN },
          slowmodeSeconds: { type: Type.NUMBER, description: 'Per-user slowmode in seconds (0 to disable).' },
          position: { type: Type.NUMBER, description: 'New position/order among its siblings.' },
          parentId: { type: Type.STRING, description: 'Move under this category id.' },
          parentName: { type: Type.STRING, description: 'Move under this category by name.' },
          bitrate: { type: Type.NUMBER, description: 'Voice channel bitrate in bits/s.' },
          userLimit: { type: Type.NUMBER, description: 'Voice channel user limit (0 = unlimited).' },
        },
      },
    },
    {
      name: 'delete_channel',
      description: 'Delete a channel. Irreversible — requires admin confirmation before it runs.',
      parameters: { type: Type.OBJECT, properties: { ...channelTarget } },
    },
    {
      name: 'set_channel_permission',
      description:
        'Set a permission overwrite on a channel for a role or member. allow/deny are arrays of permission names (e.g. allow ["ViewChannel"], deny ["SendMessages"]). Used to lock/unlock channels.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          ...channelTarget,
          targetType: { type: Type.STRING, description: '"role" or "member".' },
          targetId: { type: Type.STRING, description: 'Role or member id.' },
          targetName: { type: Type.STRING, description: 'Role or member name, if no id.' },
          allow: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Permission names to allow.' },
          deny: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Permission names to deny.' },
        },
        required: ['targetType'],
      },
    },

    // --- server (guild) settings ---
    {
      name: 'set_server_name',
      description: 'Rename the whole server (guild). Requires the Manage Server permission.',
      parameters: { type: Type.OBJECT, properties: { name: { type: Type.STRING, description: 'The new server name.' } }, required: ['name'] },
    },
    {
      name: 'set_server_icon',
      description: 'Set the server icon from a direct image URL. Requires the Manage Server permission.',
      parameters: { type: Type.OBJECT, properties: { imageUrl: { type: Type.STRING, description: 'Direct URL to the new icon image.' } }, required: ['imageUrl'] },
    },

    // --- role ordering ---
    {
      name: 'set_role_position',
      description: 'Move a role up/down in the hierarchy by setting its position (higher = more powerful, below the bot\'s own top role).',
      parameters: { type: Type.OBJECT, properties: { ...roleTarget, position: { type: Type.NUMBER, description: 'New hierarchy position.' } }, required: ['position'] },
    },

    // --- voice control ---
    {
      name: 'move_member_voice',
      description: 'Move a member who is in voice to another voice channel — or omit the channel to DISCONNECT them from voice. Requires Move Members.',
      parameters: { type: Type.OBJECT, properties: { ...userTarget, ...channelTarget } },
    },
    {
      name: 'set_voice_state',
      description: "Server-mute and/or server-deafen a member who is in voice (set mute/deaf true or false). Requires Mute/Deafen Members.",
      parameters: { type: Type.OBJECT, properties: { ...userTarget, mute: { type: Type.BOOLEAN }, deaf: { type: Type.BOOLEAN } } },
    },

    // --- messages: pins ---
    {
      name: 'pin_message',
      description: 'Pin a message (by id) in a channel.',
      parameters: { type: Type.OBJECT, properties: { ...channelTarget, messageId: { type: Type.STRING, description: 'Id of the message to pin.' } }, required: ['messageId'] },
    },
    {
      name: 'unpin_message',
      description: 'Unpin a message (by id) in a channel.',
      parameters: { type: Type.OBJECT, properties: { ...channelTarget, messageId: { type: Type.STRING, description: 'Id of the message to unpin.' } }, required: ['messageId'] },
    },

    // --- invites & threads ---
    {
      name: 'create_invite',
      description: 'Create an invite link to the server (optionally from a specific channel, with expiry/use limits). Returns the invite URL.',
      parameters: {
        type: Type.OBJECT,
        properties: { ...channelTarget, maxAgeSeconds: { type: Type.NUMBER, description: '0 = never expires.' }, maxUses: { type: Type.NUMBER, description: '0 = unlimited uses.' } },
      },
    },
    {
      name: 'create_thread',
      description: 'Create a thread in a text channel.',
      parameters: { type: Type.OBJECT, properties: { ...channelTarget, name: { type: Type.STRING, description: 'Thread name.' } }, required: ['name'] },
    },

    // --- custom emojis ---
    {
      name: 'create_emoji',
      description: 'Add a custom server emoji from a direct image URL. Requires Manage Expressions.',
      parameters: { type: Type.OBJECT, properties: { name: { type: Type.STRING, description: 'Emoji name (no colons).' }, imageUrl: { type: Type.STRING, description: 'Direct image URL.' } }, required: ['name', 'imageUrl'] },
    },
    {
      name: 'delete_emoji',
      description: 'Delete a custom server emoji (by id or name). Irreversible — requires admin confirmation.',
      parameters: { type: Type.OBJECT, properties: { emojiId: { type: Type.STRING }, emojiName: { type: Type.STRING } } },
    },

    // --- bulk nickname rename ---
    {
      name: 'rename_members_bulk',
      description:
        'Rename EVERYONE in the server at once using a pattern. pattern supports {n} (a running counter starting at `start`) and {name} (their username) — e.g. pattern "{n}" start 1 numbers everyone 1, 2, 3 … to the member count. Bots and protected admins are skipped. Server-wide — requires admin confirmation.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          pattern: { type: Type.STRING, description: 'Nickname template, e.g. "{n}" or "Guest {n}" or "{name} 🌟".' },
          start: { type: Type.NUMBER, description: 'Starting number for {n} (default 1).' },
          includeBots: { type: Type.BOOLEAN, description: 'Also rename bots (default false).' },
        },
        required: ['pattern'],
      },
    },

    // --- messaging ---
    {
      name: 'send_channel_message',
      description:
        'Post a message into a channel — plain text, a rich EMBED, media, or any mix (e.g. type rules ' +
        'into #rules). Defaults to the CURRENT channel if none given. Provide content and/or embed. ' +
        'Mentions are not pinged unless allowMentions is true.',
      parameters: {
        type: Type.OBJECT,
        properties: { ...channelTarget, content: { type: Type.STRING, description: 'Message text (max 2000 chars).' }, embed: embedParam, mediaUrls: mediaUrlsParam, allowMentions: { type: Type.BOOLEAN } },
      },
    },
    {
      name: 'send_dm',
      description:
        'Send a direct message to a member — plain text, a rich EMBED card, attached images/gifs, or ' +
        'any mix (DMs DO support embeds and media through this tool). e.g. "DM me a summary" or terrorize ' +
        "an inbox with a gif. Provide content, embed, and/or mediaUrls. The requesting admin is the usual target.",
      parameters: { type: Type.OBJECT, properties: { ...userTarget, content: { type: Type.STRING, description: 'DM text (max 2000 chars).' }, embed: embedParam, mediaUrls: mediaUrlsParam } },
    },
    {
      name: 'purge_messages',
      description: 'Bulk-delete the most recent messages in a channel (defaults to the CURRENT channel if none given; max 100, younger than 14 days). Large purges require admin confirmation.',
      parameters: { type: Type.OBJECT, properties: { ...channelTarget, count: { type: Type.NUMBER, description: 'How many recent messages to delete.' } }, required: ['count'] },
    },

    // --- scheduled messages (queue something to fire later; survives restarts) ---
    ...(config.scheduler?.enabled === false
      ? []
      : [
          {
            name: 'schedule_message',
            description:
              'Queue a message to be sent LATER — to a channel (channelId/channelName) OR as a DM ' +
              '(userId/username with no channel). Supports text, an embed, and/or media, exactly like ' +
              'send_channel_message/send_dm. Set the time with delaySeconds/delayMinutes/delayHours ' +
              '(relative) OR atIso (absolute ISO 8601, e.g. "2026-06-20T03:00:00Z"). The current time is ' +
              'given to you in context — use it to compute absolute times like "3am". Returns an id you ' +
              'can cancel with cancel_scheduled_message.',
            parameters: {
              type: Type.OBJECT,
              properties: {
                ...channelTarget,
                ...userTarget,
                content: { type: Type.STRING, description: 'Message text (max 2000 chars).' },
                embed: embedParam,
                mediaUrls: mediaUrlsParam,
                allowMentions: { type: Type.BOOLEAN },
                delaySeconds: { type: Type.NUMBER, description: 'Fire this many seconds from now.' },
                delayMinutes: { type: Type.NUMBER, description: 'Fire this many minutes from now.' },
                delayHours: { type: Type.NUMBER, description: 'Fire this many hours from now.' },
                atIso: { type: Type.STRING, description: 'Absolute send time as ISO 8601 (overrides the delay fields).' },
              },
            },
          },
          {
            name: 'list_scheduled_messages',
            description: 'List the messages currently queued to send later (id, when, target, preview).',
            parameters: { type: Type.OBJECT, properties: {} },
          },
          {
            name: 'cancel_scheduled_message',
            description: 'Cancel a pending scheduled message by its id (from list_scheduled_messages).',
            parameters: { type: Type.OBJECT, properties: { id: { type: Type.NUMBER, description: 'The scheduled message id to cancel.' } }, required: ['id'] },
          },
        ]),
  ];
}

export const MODERATION_TOOL_NAMES = new Set(buildModerationTools().map((t) => t.name));

export default buildModerationTools;
