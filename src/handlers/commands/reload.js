// !reload [skill] — admin only. Re-imports a skill from skills/ so hand-edits to the file take
// effect without a restart. With no argument it lists what's loadable.
//
// No confirmation prompt on purpose: this only re-runs code already sitting in skills/ — either
// previously confirmed or edited by someone with filesystem access. It cannot promote a draft, so
// model-authored code still has to go through the confirm button.

import { reply } from './_shared.js';

export const name = 'reload';
export const adminOnly = true;
export const guildOnly = true;

export async function execute({ message, args, config, services }) {
  if (config.skills?.enabled === false || !services.skills) {
    await reply(message, 'the skill system is disabled.');
    return;
  }

  const { skills } = services.skills.list();
  if (!args.length) {
    await reply(
      message,
      skills.length
        ? `Reload which? ${skills.map((s) => `\`${s.name}\``).join(', ')}\nUse \`${config.discord.prefix}reload <name>\`.`
        : 'no skills installed yet.',
    );
    return;
  }

  const res = await services.skills.reload(args[0]);
  if (res.error) {
    await reply(message, `❌ ${res.error}${res.note ? `\n-# ${res.note}` : ''}`);
    return;
  }
  const bits = [
    res.events.length ? `events: ${res.events.join(', ')}` : null,
    res.command ? `command: !${res.command}` : null,
  ].filter(Boolean);
  await reply(message, `🔄 Reloaded **${res.name}**${bits.length ? ` (${bits.join(' · ')})` : ''}.`);
}

export default { name, adminOnly, guildOnly, execute };
