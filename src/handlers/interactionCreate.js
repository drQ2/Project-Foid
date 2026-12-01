// Handles component interactions. Right now: the profile "What I remember" button, which
// replies with an ephemeral (invisible) list of the artifacts the bot has saved about a user.
// Built as a factory so it captures config/services, mirroring messageCreate.

import { MessageFlags } from 'discord.js';

import { logger } from '../core/logger.js';
import { routeSlash } from './slash/index.js';

export function createInteractionHandler({ config, client, services }) {
  return async function onInteraction(interaction) {
    try {
      if (interaction.guildId && interaction.guildId !== config.discord.guildId) return;

      // Blocked users get an invisible notice and nothing else.
      if (services.block.isBlocked(interaction.user.id)) {
        if (interaction.isRepliable()) {
          await interaction
            .reply({ content: "You're blocked.", flags: MessageFlags.Ephemeral })
            .catch(() => {});
        }
        return;
      }

      // Slash commands.
      if (interaction.isChatInputCommand()) {
        await routeSlash({ interaction, config, client: client ?? interaction.client, services });
        return;
      }

      // Skill components (buttons / select menus / modals). Skills namespace their customIds as
      // "skill:<name>:<whatever>", so the id names its own owner — a skill only ever receives its
      // own interactions and can't intercept the bot's buttons or another skill's. Routed here
      // rather than via a client.on in index.js so it inherits the guild + blocked-user gates above.
      const customId = interaction.customId ?? '';
      if (customId.startsWith('skill:')) {
        const skillName = customId.split(':')[1] ?? '';
        const handled = await services.skills?.dispatchTo(skillName, 'interactionCreate', interaction);
        if (!handled && interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
          // The skill was removed/reloaded since the message was posted — say so instead of
          // leaving Discord's "interaction failed" spinner.
          await interaction
            .reply({ content: 'that button belongs to a skill that is no longer active.', flags: MessageFlags.Ephemeral })
            .catch(() => {});
        }
        return;
      }

      if (!interaction.isButton()) return;

      const [action, userId] = interaction.customId.split(':');
      if (action !== 'artifacts') return;

      // Privacy lock: you can only reveal the notes the bot saved about YOU — except bot admins,
      // who may view anyone's remembered facts (moderation/oversight). Still ephemeral either way.
      const isAdmin = (config.discord.adminIds ?? []).includes(interaction.user.id);
      if (interaction.user.id !== userId && !isAdmin) {
        await interaction.reply({
          content: "those notes are between me and them — not for you to snoop. 🤫",
          flags: MessageFlags.Ephemeral,
          allowedMentions: { parse: [] },
        });
        return;
      }

      const rows = services.artifacts.forUser(userId);
      await interaction.reply({
        content: formatArtifacts(rows, userId),
        flags: MessageFlags.Ephemeral, // invisible — only the clicker sees it
        allowedMentions: { parse: [] },
      });
    } catch (err) {
      logger.error('Interaction error:', err.message);
      if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
        interaction
          .reply({ content: "couldn't pull that up right now.", flags: MessageFlags.Ephemeral })
          .catch(() => {});
      }
    }
  };
}

function formatArtifacts(rows, userId) {
  if (!rows.length) {
    return `🗂 I haven't jotted anything down about <@${userId}> yet.`;
  }
  const lines = rows.map((r) => `• ${r.category ? `**${r.category}** — ` : ''}${r.content}`);
  let body = `🗂 **What I've got saved on <@${userId}>:**\n${lines.join('\n')}`;
  if (body.length > 1900) body = `${body.slice(0, 1900)}\n…(and more)`;
  return body;
}

export default createInteractionHandler;
