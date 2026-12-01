// !swap_persona [name] — admin only. Switches the active persona in real time (no restart).
// With no argument it lists the available persona files. Swapping automatically runs the
// equivalent of !forget first, so the new character starts with a clean conversational slate.
//
// The persona's file name becomes the bot's display name (e.g. personalities/Foid-Chan.txt ->
// "Foid-Chan"). The change is persisted to config.json so it survives a restart.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, basename, resolve } from 'node:path';

import { logger } from '../../core/logger.js';

export const name = 'swap_persona';
export const adminOnly = true;

export async function execute({ message, args, config, services }) {
  const dir = dirname(config.paths.basePersona);
  const available = listPersonas(dir);

  // No arg → list options.
  if (!args.length) {
    await reply(
      message,
      available.length
        ? `Current persona: **${config.personaName}**\nAvailable: ${available.map((a) => `\`${a}\``).join(', ')}\n\nUse \`${config.discord.prefix}swap_persona <name>\`.`
        : 'No persona files found in the personalities folder.',
    );
    return;
  }

  // Join all args so multi-word persona names work (e.g. "Yaoi Expert").
  const requested = args.join(' ').replace(/\.txt$/i, '').trim();

  if (requested === config.personaName) {
    await reply(message, `Already running **${requested}**.`);
    return;
  }

  const file = join(dir, `${requested}.txt`);
  if (!existsSync(file)) {
    await reply(
      message,
      `No persona file \`${requested}.txt\`. Available: ${available.map((a) => `\`${a}\``).join(', ') || 'none'}`,
    );
    return;
  }

  // 1. Forget the OLD persona's conversation first (clean slate for the new one).
  const removed = services.memory.clearCurrentPersona();
  services.mediaContext.clearAll();

  // 2. Apply the swap across config + the live services.
  const relPath = `personalities/${requested}.txt`;
  config.files.basePersona = relPath;
  config.paths.basePersona = resolve(config.paths.root, relPath);
  config.personaName = requested;
  services.personality.setPersona(config.paths.basePersona);
  services.memory.setPersona(requested);

  // 3. Update the display name (guild nickname) to match.
  let nickNote = '';
  try {
    const me = message.guild.members.me ?? (await message.guild.members.fetchMe());
    await me.setNickname(requested);
  } catch (err) {
    nickNote = ' (couldn’t update my display name — missing the "Change Nickname" permission.)';
    logger.warn(`swap_persona: could not set nickname: ${err.message}`);
  }

  // 4. Persist to config.json so the swap survives a restart.
  try {
    persistBasePersona(config, relPath);
  } catch (err) {
    logger.warn(`swap_persona: could not persist config.json: ${err.message}`);
  }

  logger.info(`Persona swapped to "${requested}" (forgot ${removed} old row(s)).`);
  await reply(
    message,
    `🔄 Swapped to **${requested}** and wiped ${removed} old message row(s). Fresh memory.${nickNote}`,
  );
}

function listPersonas(dir) {
  try {
    return readdirSync(dir)
      .filter((f) => f.toLowerCase().endsWith('.txt'))
      .map((f) => basename(f, '.txt'));
  } catch {
    return [];
  }
}

// Update only the basePersona value in config.json, preserving the file's formatting.
function persistBasePersona(config, relPath) {
  const p = join(config.paths.root, 'config.json');
  const raw = readFileSync(p, 'utf8');
  const updated = raw.replace(/("basePersona"\s*:\s*")[^"]*(")/, `$1${relPath}$2`);
  if (updated === raw) throw new Error('basePersona key not found in config.json');
  writeFileSync(p, updated);
}

function reply(message, content) {
  return message.reply({ content, allowedMentions: { repliedUser: false } });
}

export default { name, adminOnly, execute };
