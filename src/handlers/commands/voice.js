// !voice [name] — admin only. Show or change the bot's TTS voice (Gemini prebuilt voices).
// With no name: lists options + the current voice. With a name: sets it, persists to config.json,
// and (in live mode, if currently in a VC) reconnects so it takes effect immediately.

import { readFileSync, writeFileSync } from 'node:fs';
import { join as pathJoin } from 'node:path';

import { logger } from '../../core/logger.js';

export const name = 'voice';
export const adminOnly = true;
export const guildOnly = true;

// All 30 Gemini prebuilt voices (shared by 3.1 TTS and the 3.1 Live API), with Google's style
// descriptor. Astronomical names. New voices can still be used even if not listed here.
const VOICES = {
  Zephyr: 'bright', Puck: 'upbeat', Charon: 'informative', Kore: 'firm', Fenrir: 'excitable',
  Leda: 'youthful', Orus: 'firm', Aoede: 'breezy', Callirrhoe: 'easy-going', Autonoe: 'bright',
  Enceladus: 'breathy', Iapetus: 'clear', Umbriel: 'easy-going', Algieba: 'smooth', Despina: 'smooth',
  Erinome: 'clear', Algenib: 'gravelly', Rasalgethi: 'informative', Laomedeia: 'upbeat', Achernar: 'soft',
  Alnilam: 'firm', Schedar: 'even', Gacrux: 'mature', Pulcherrima: 'forward', Achird: 'friendly',
  Zubenelgenubi: 'casual', Vindemiatrix: 'gentle', Sadachbia: 'lively', Sadaltager: 'knowledgeable',
  Sulafat: 'warm',
};
const VOICE_NAMES = Object.keys(VOICES);

export async function execute({ message, args, config, services }) {
  const mode = config.voice?.mode ?? 'live';
  const current = config.voice?.tts?.voice ?? 'Kore';

  if (!args.length) {
    const list = VOICE_NAMES.map((v) => `${v} (${VOICES[v]})`).join(', ');
    await reply(
      message,
      `🎙️ Current voice: **${current}** (${mode} mode).\n` +
        `**Voices:** ${list}.\n` +
        `Change it with \`${config.discord.prefix}voice <name>\`.`,
    );
    return;
  }

  const picked = normalize(args[0]);

  // Apply to the in-memory config (shared by reference with the voice manager).
  config.voice = config.voice ?? {};
  config.voice.tts = config.voice.tts ?? {};
  config.voice.tts.voice = picked;

  let persistNote = '';
  try {
    persistVoice(config, picked);
  } catch (err) {
    logger.warn(`Could not persist voice to config.json: ${err.message}`);
    persistNote = ' (note: could not save it to config.json, so it resets on restart)';
  }

  // If currently in a VC under live mode, reconnect so the new voice takes effect now.
  let applied = ' It applies next time I join a voice channel.';
  const me = message.guild?.members?.me;
  if (mode === 'live' && services.voice?.isConnected?.(message.guild.id) && me?.voice?.channel) {
    try {
      services.voice.leave(message.guild.id);
      await services.voice.join(me.voice.channel);
      applied = ' Reconnected with the new voice.';
    } catch (err) {
      applied = ` (couldn't reconnect right now: ${err.message})`;
    }
  } else if (mode === 'pipeline') {
    applied = ' It applies on my next spoken reply.';
  }

  const style = VOICES[picked] ? ` — ${VOICES[picked]}` : '';
  await reply(message, `🎙️ Voice set to **${picked}**${style}.${applied}${persistNote}`);
}

// Match a known voice case-insensitively (canonical casing), else title-case the input.
function normalize(input) {
  const found = VOICE_NAMES.find((v) => v.toLowerCase() === input.toLowerCase());
  if (found) return found;
  return input.charAt(0).toUpperCase() + input.slice(1).toLowerCase();
}

// Rewrite only the tts "voice" string value in config.json, preserving formatting.
function persistVoice(config, picked) {
  const p = pathJoin(config.paths.root, 'config.json');
  const raw = readFileSync(p, 'utf8');
  const updated = raw.replace(/("voice"\s*:\s*")[^"]*(")/, `$1${picked}$2`);
  if (updated === raw) throw new Error('voice key not found');
  writeFileSync(p, updated);
}

function reply(message, content) {
  return message.reply({ content, allowedMentions: { repliedUser: false } });
}

export default { name, adminOnly, guildOnly, execute };
