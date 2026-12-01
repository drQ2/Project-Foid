// Orchestrates moderation tool calls for one message: authorization gate, immediate-vs-confirmation
// classification, execution, queueing, and audit logging. Created per message in the chat pipeline
// and handed to the ToolDispatcher, which delegates any moderation tool call here.
//
// Confirmation policy (per config): destructive (delete_channel/role) and server-wide/bulk actions
// are NOT executed inline — they're queued and run only after the admin confirms (see confirm.js).
// Everything else runs immediately so dependent steps (create channel -> post in it) can chain on
// real ids. A mass-single-action safety net defers excess bans/kicks to confirmation too.

import * as actions from './actions.js';
import { MODERATION_TOOL_NAMES } from './tools.js';
import { auditModeration } from './log.js';
import { logger } from '../core/logger.js';

export class ModerationRunner {
  constructor({ config, message, authorized }) {
    this.config = config;
    this.message = message;
    this.guild = message.guild;
    this.authorized = authorized;
    this.botId = message.client.user.id;
    this.actorLabel = `${message.author.username} (${message.author.id})`;
    this.ctx = {
      guild: this.guild,
      client: message.client,
      config,
      botId: this.botId,
      actorId: message.author.id,
      channel: message.channel, // the channel the command ran in — default for channel ops
      reason: `Foid-Chan moderation by ${this.actorLabel}`,
    };
    this.pending = []; // [{ summary, run: async () => result }] awaiting confirmation
    this.executed = []; // action names performed immediately (for a final summary)
    this.bulkThreshold = config.moderation?.bulkThreshold ?? 5;
    this.destructiveCount = 0;
  }

  static handles(name) {
    return MODERATION_TOOL_NAMES.has(name);
  }

  // Entry point the dispatcher calls per moderation tool call. Returns a plain result object.
  async handle(call) {
    const { name, args = {} } = call;
    if (!this.authorized) {
      return { error: 'moderation tools are admin-only; this user is not authorized to use them' };
    }
    if (!this.guild) {
      return { error: 'moderation actions must run in a server, not a DM' };
    }
    try {
      return await this.#route(name, args);
    } catch (err) {
      logger.error(`moderation tool ${name} failed:`, err.message);
      return { error: `moderation action failed: ${err.message}` };
    }
  }

  #route(name, args) {
    switch (name) {
      // read / resolve — always immediate, not audited
      case 'list_members':
        return actions.listMembers(this.ctx, args);
      case 'list_roles':
        return actions.listRoles(this.ctx);
      case 'list_channels':
        return actions.listChannels(this.ctx);

      // destructive (irreversible) — confirm
      case 'delete_channel':
        if (!args.channelId && !args.channelName) {
          return { error: 'name the channel to delete — delete_channel does not assume the current channel' };
        }
        return this.#queue(`Delete channel "${args.channelName ?? args.channelId}"`, () => actions.deleteChannel(this.ctx, args));
      case 'delete_role':
        return this.#queue(`Delete role "${args.roleName ?? args.roleId}"`, () => actions.deleteRole(this.ctx, args));
      case 'delete_emoji':
        return this.#queue(`Delete emoji "${args.emojiName ?? args.emojiId}"`, () => actions.deleteEmoji(this.ctx, args));

      // bulk / server-wide changes — confirm
      case 'assign_role_bulk':
        return this.#queueBulkRole(args, 'add');
      case 'remove_role_bulk':
        return this.#queueBulkRole(args, 'remove');
      case 'rename_members_bulk':
        return this.#queueBulkRename(args);

      // purge — confirm only when large
      case 'purge_messages': {
        const count = Number(args.count) || 0;
        if (count >= this.bulkThreshold) {
          const ch = actions.resolveChannelOrCurrent(this.ctx, args);
          const label = ch?.name ? `#${ch.name}` : args.channelName ?? args.channelId ?? 'this channel';
          return this.#queue(`Purge ${count} messages from ${label}`, () => actions.purgeMessages(this.ctx, args));
        }
        return this.#immediate(() => actions.purgeMessages(this.ctx, args));
      }

      // single, reversible-but-destructive member actions — immediate, with a mass safety net
      case 'ban_member':
        return this.#destructiveSingle('ban', () => actions.banMember(this.ctx, args), args);
      case 'kick_member':
        return this.#destructiveSingle('kick', () => actions.kickMember(this.ctx, args), args);

      case 'timeout_member':
        return this.#immediate(() => actions.timeoutMember(this.ctx, args));
      case 'remove_timeout':
        return this.#immediate(() => actions.removeTimeout(this.ctx, args));
      case 'unban_member':
        return this.#immediate(() => actions.unbanMember(this.ctx, args));
      case 'set_nickname':
        return this.#immediate(() => actions.setNickname(this.ctx, args));

      // roles (non-bulk) — immediate
      case 'create_role':
        return this.#immediate(() => actions.createRole(this.ctx, args));
      case 'edit_role':
        return this.#immediate(() => actions.editRole(this.ctx, args));
      case 'assign_role':
        return this.#immediate(() => actions.assignRole(this.ctx, args));
      case 'remove_role':
        return this.#immediate(() => actions.removeRole(this.ctx, args));

      // channels (non-delete) — immediate
      case 'create_channel':
        return this.#immediate(() => actions.createChannel(this.ctx, args));
      case 'edit_channel':
        return this.#immediate(() => actions.editChannel(this.ctx, args));
      case 'set_channel_permission':
        return this.#immediate(() => actions.setChannelPermission(this.ctx, args));

      // server settings — immediate (significant but reversible)
      case 'set_server_name':
        return this.#immediate(() => actions.setServerName(this.ctx, args));
      case 'set_server_icon':
        return this.#immediate(() => actions.setServerIcon(this.ctx, args));

      // role ordering — immediate
      case 'set_role_position':
        return this.#immediate(() => actions.setRolePosition(this.ctx, args));

      // voice control — immediate
      case 'move_member_voice':
        return this.#immediate(() => actions.moveMemberVoice(this.ctx, args));
      case 'set_voice_state':
        return this.#immediate(() => actions.setVoiceState(this.ctx, args));

      // pins, invites, threads, emoji-create — immediate
      case 'pin_message':
        return this.#immediate(() => actions.pinMessage(this.ctx, args));
      case 'unpin_message':
        return this.#immediate(() => actions.unpinMessage(this.ctx, args));
      case 'create_invite':
        return this.#immediate(() => actions.createInvite(this.ctx, args));
      case 'create_thread':
        return this.#immediate(() => actions.createThread(this.ctx, args));
      case 'create_emoji':
        return this.#immediate(() => actions.createEmoji(this.ctx, args));

      // messaging — immediate
      case 'send_channel_message':
        return this.#immediate(() => actions.sendChannelMessage(this.ctx, args));
      case 'send_dm':
        return this.#immediate(() => actions.sendDirectMessage(this.ctx, args));

      // scheduled messages — immediate (they just queue/cancel; delivery is the scheduler's job)
      case 'schedule_message':
        return this.#immediate(() => actions.scheduleMessage(this.ctx, args));
      case 'list_scheduled_messages':
        return actions.listScheduledMessages();
      case 'cancel_scheduled_message':
        return this.#immediate(() => actions.cancelScheduledMessage(this.ctx, args));

      default:
        return { error: `unknown moderation tool: ${name}` };
    }
  }

  async #immediate(fn) {
    const result = await fn();
    return this.#record(result);
  }

  // Mass-action safety net: once single destructive actions exceed the bulk threshold within one
  // task, defer further ones to confirmation so "ban everyone" one-by-one can't slip through.
  async #destructiveSingle(verb, fn, args) {
    this.destructiveCount += 1;
    if (this.destructiveCount > this.bulkThreshold) {
      return this.#queue(`${verb} ${args.username ?? args.userId ?? 'user'} (past the bulk safety threshold)`, fn);
    }
    return this.#immediate(fn);
  }

  #queue(summary, run) {
    this.pending.push({ summary, run });
    return {
      queued: true,
      awaitingConfirmation: true,
      summary,
      note: 'Queued — needs admin confirmation, which is requested after you finish planning. Tell the user this will need their OK.',
    };
  }

  async #queueBulkRole(args, mode) {
    const info = await actions.bulkRoleTargets(this.ctx, { ...args, mode });
    if (info.error) return info;
    const verb = mode === 'add' ? 'Assign' : 'Remove';
    const summary = `${verb} role "${info.role.name}" ${mode === 'add' ? 'to' : 'from'} ${info.count} member(s) ${args.includeBots ? '(incl. bots)' : '(excluding bots)'}`;
    this.pending.push({ summary, run: () => actions.applyBulkRole(this.ctx, { role: info.role, members: info.members, mode }) });
    return { queued: true, awaitingConfirmation: true, summary, count: info.count };
  }

  async #queueBulkRename(args) {
    const info = await actions.bulkRenameTargets(this.ctx, args);
    if (info.error) return info;
    const summary = `Rename ${info.count} member(s) with pattern "${args.pattern ?? '{n}'}" (start ${args.start ?? 1})${args.includeBots ? ', incl. bots' : ', excluding bots'}`;
    this.pending.push({ summary, run: () => actions.applyBulkRename(this.ctx, { ...args, members: info.members }) });
    return { queued: true, awaitingConfirmation: true, summary, count: info.count };
  }

  #record(result) {
    if (result && result.success) {
      this.executed.push(result.action ?? 'action');
      auditModeration({ actor: this.actorLabel, action: result.action ?? 'action', detail: JSON.stringify(result), result: 'ok' });
    } else if (result && result.error) {
      auditModeration({ actor: this.actorLabel, action: 'denied/failed', detail: result.error, result: 'error' });
    }
    return result;
  }

  hasPending() {
    return this.pending.length > 0;
  }

  // Run all queued (now-confirmed) actions in order, recording each. Returns per-action results.
  async runConfirmed() {
    const results = [];
    for (const item of this.pending) {
      try {
        const r = await item.run();
        this.#record(r);
        results.push({ summary: item.summary, ...r });
      } catch (err) {
        auditModeration({ actor: this.actorLabel, action: 'failed', detail: `${item.summary}: ${err.message}`, result: 'error' });
        results.push({ summary: item.summary, error: err.message });
      }
    }
    this.pending = [];
    return results;
  }
}

export default ModerationRunner;
