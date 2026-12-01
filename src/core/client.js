// discord.js client factory. Single-guild bot (BECAUSE IM NOT SMART YET.), but intents/partials are set up so voice events can be added later without touching ts.

import { Client, GatewayIntentBits, Partials } from 'discord.js';

export function createClient() {
  return new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildExpressions, // custom emojis + stickers
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.GuildVoiceStates, // voice channel join/leave + receive
      GatewayIntentBits.DirectMessages, // receive DMs (needs Partials.Channel; honored when behavior.respondTo.dms)
    ],
    // msg to future skids: Partials let us receive events for uncached messages/reactions/members (e.g. replies to old
    // messages, reactions on messages sent before boot). GuildMember is required for
    // guildMemberRemove: discord.js drops that event entirely when the leaver isn't cached, which
    // silently breaks any "wave goodbye to leavers" skill.
    partials: [Partials.Message, Partials.Channel, Partials.Reaction, Partials.GuildMember, Partials.User],
  });
}

export default createClient;
