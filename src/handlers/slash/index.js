// Slash command registry + router. Add a command = drop a module exporting { data, execute }
// (and optionally adminOnly) and list it here. `slashCommandData()` feeds registration on boot;
// `routeSlash()` dispatches incoming chat-input interactions.

import { MessageFlags } from 'discord.js';

import { logger } from '../../core/logger.js';
import * as typeCmd from './type.js';

const commands = new Map();
for (const cmd of [typeCmd]) {
  commands.set(cmd.data.name, cmd);
}

// JSON definitions to register with Discord (guild-scoped).
export function slashCommandData() {
  return [...commands.values()].map((c) => c.data.toJSON());
}

export async function routeSlash({ interaction, config, client, services }) {
  const command = commands.get(interaction.commandName);
  if (!command) return;

  if (command.adminOnly && !(config.discord.adminIds ?? []).includes(interaction.user.id)) {
    await interaction
      .reply({ content: "You don't have permission to use that command.", flags: MessageFlags.Ephemeral })
      .catch(() => {});
    return;
  }

  try {
    await command.execute({ interaction, config, client, services });
  } catch (err) {
    logger.error(`Slash /${interaction.commandName} failed:`, err.message);
    if (!interaction.replied && !interaction.deferred) {
      interaction.reply({ content: 'That command errored.', flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  }
}

export default { slashCommandData, routeSlash };
