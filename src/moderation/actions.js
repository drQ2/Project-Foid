// Barrel for the moderation actions. The implementations live in ./actions/* (split by domain:
// resolvers, members, roles, channels, server, messaging, scheduled). This file re-exports them all
// so existing imports keep working:
//   import * as actions from './actions.js'                 (runner)
//   import { resolveChannel } from '../moderation/actions.js' (dispatcher)
//   import { buildMessagePayload } from '../moderation/actions.js' (scheduler)
//
// Each executor takes a shared ctx = { guild, client, config, botId, actorId, channel, reason } and
// returns a plain result object ({ success, … } or { error }). Destructive member-targeting ops
// enforce isProtectedTarget as defense in depth; the runner adds authorization + confirmation.

export * from './actions/resolvers.js';
export * from './actions/members.js';
export * from './actions/roles.js';
export * from './actions/channels.js';
export * from './actions/server.js';
export * from './actions/messaging.js';
export * from './actions/scheduled.js';
