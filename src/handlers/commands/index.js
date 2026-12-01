// Prefix command router. Adding a command = drop a module with { name, execute } and
// register it here. Keeps command logic out of the chat pipeline.

import { logger } from '../../core/logger.js';
import * as profile from './profile.js';
import * as help from './help.js';
import * as leaderboard from './leaderboard.js';
import * as divorce from './divorce.js';
import * as marry from './marry.js';
import * as forget from './forget.js';
import * as swapPersona from './swapPersona.js';
import * as setAffection from './setAffection.js';
import * as block from './block.js';
import * as unblock from './unblock.js';
import * as join from './join.js';
import * as leave from './leave.js';
import * as play from './play.js';
import * as voice from './voice.js';
import * as r34 from './r34.js';
import * as reload from './reload.js';

const commands = new Map();
for (const cmd of [
  profile, help, forget, swapPersona, setAffection, block, unblock, join, leave, play, voice,
  leaderboard, divorce, marry, r34, reload,
]) {
  commands.set(cmd.name, cmd);
  for (const alias of cmd.aliases ?? []) commands.set(alias, cmd);
}

// Names a skill may NOT take: built-ins always win the lookup below, so a skill using one of these
// would have a permanently dead !command. SkillsService rejects them at creation time.
export const RESERVED_COMMAND_NAMES = new Set(commands.keys());

// True if the message was handled as a command (so the chat pipeline should stop).
export async function routeCommand({ message, config, services }) {
  const prefix = config.discord.prefix;
  if (!prefix || !message.content.startsWith(prefix)) return false;

  const withoutPrefix = message.content.slice(prefix.length).trim();
  const [cmdName, ...args] = withoutPrefix.split(/\s+/);
  const command = commands.get(cmdName.toLowerCase());
  // Unknown built-in → maybe a skill command (bot-authored plugins). Built-ins always win the name.
  if (!command) {
    return (await services.skills?.runCommand(cmdName.toLowerCase(), message, args)) ?? false;
  }

  // Admin gate: commands flagged adminOnly require the author to be in config.discord.adminIds.
  if (command.adminOnly && !(config.discord.adminIds ?? []).includes(message.author.id)) {
    await message.reply("You don't have permission to use that command.").catch(() => {});
    return true;
  }

  // Guild gate: commands flagged guildOnly (voice/music) have no meaning in a DM.
  if (command.guildOnly && !message.guild) {
    await message.reply('that only works in the server.').catch(() => {});
    return true;
  }

  try {
    await command.execute({ message, args, config, services });
  } catch (err) {
    logger.error(`Command "${cmdName}" failed:`, err.message);
    await message.reply('That command tripped over itself. Try again later.').catch(() => {});
  }
  return true;
}

export default routeCommand;
