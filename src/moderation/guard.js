// Authorization + protection rules for the agentic moderation module.
//
// Two independent gates:
//   1. isModerationAuthorized — WHO may command moderation (the requester).
//   2. isProtectedTarget      — WHO may NOT be targeted by destructive actions.
//
// Both are enforced defensively at execution time (in the runner), not just by which tools the model
// is shown — so even a hallucinated/forced tool call can't escalate.

import { PermissionFlagsBits } from 'discord.js';

// Authorized = listed in config.discord.adminIds, OR (when moderation.allowDiscordAdmins is on) the
// requesting member holds Discord's Administrator permission in the guild.
export function isModerationAuthorized({ config, authorId, member }) {
  const adminIds = config.discord?.adminIds ?? [];
  if (adminIds.includes(authorId)) return true;
  if (config.moderation?.allowDiscordAdmins && member?.permissions?.has?.(PermissionFlagsBits.Administrator)) {
    return true;
  }
  return false;
}

// A member is protected from destructive moderation (ban/kick/timeout/nick/role changes) when they
// are the bot itself, the guild owner, a configured bot admin, or — unless protectGuildAdmins is
// explicitly disabled — anyone holding the Administrator permission. Discord's own role hierarchy
// still applies on top of this (the bot can never act above its own highest role).
export function isProtectedTarget({ config, guild, member, botId }) {
  if (!member) return false;
  if (botId && member.id === botId) return true;
  if (guild && member.id === guild.ownerId) return true;
  if ((config.discord?.adminIds ?? []).includes(member.id)) return true;
  if (config.moderation?.protectGuildAdmins !== false && member.permissions?.has?.(PermissionFlagsBits.Administrator)) {
    return true;
  }
  return false;
}

export default { isModerationAuthorized, isProtectedTarget };
