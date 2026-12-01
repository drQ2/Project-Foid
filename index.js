// Foid-Chan — entrypoint. Boot order: check deps -> load+validate config -> check bs
// dirs/db/files -> init services -> wire handlers -> log in. GG.
// I have TRIED to make the code as readable as possible. 

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { loadConfig } from './src/core/config.js';
import { logger } from './src/core/logger.js';
import { createClient } from './src/core/client.js';
import { ensureDependencies, ensureDirectories, ensureContentFiles } from './src/core/bootstrap.js';
import { initDatabase } from './src/db/database.js';
import { initGemini } from './src/gemini/client.js';
import { initDeepseek } from './src/deepseek/client.js';
import { buildToolDeclarations } from './src/gemini/tools.js';
import { initModerationLog } from './src/moderation/log.js';

import { AffectionService } from './src/services/affection.js';
import { MemoryService } from './src/services/memory.js';
import { MediaService } from './src/services/media.js';
import { PersonalityService } from './src/services/personality.js';
import { EmojiService } from './src/services/emoji.js';
import { ArtifactsService } from './src/services/artifacts.js';
import { MediaContextService } from './src/services/mediaContext.js';
import { BlockService } from './src/services/block.js';
import { MoodService } from './src/services/moods.js';
import { LeaderboardService } from './src/services/leaderboard.js';
import { SkillsService } from './src/services/skills.js';
import { VoiceManager } from './src/voice/manager.js';
import { LiveVoiceManager } from './src/voice/live.js';
import { MusicService } from './src/voice/music.js';
import { initVoiceLog } from './src/voice/log.js';
import { createScheduler } from './src/scheduler/index.js';

import { createMessageHandler } from './src/handlers/messageCreate.js';
import { createInteractionHandler } from './src/handlers/interactionCreate.js';
import { slashCommandData } from './src/handlers/slash/index.js';

import { Events, ActivityType } from 'discord.js';

async function main() {
  // Self-heal missing modules before anything imports them at runtime.
  ensureDependencies();

  const config = loadConfig();
  logger.setLevel(config.logging?.level ?? 'info');
  logger.info('Booting Foid-Chan...');

  ensureDirectories(config);
  ensureContentFiles(config);

  initDatabase(config);
  initGemini(config);
  // DeepSeek mode (optional, CHECK CONFIG. pls.): when enabled, all TEXT-only generation routes to DeepSeek and only (GLORY TO THE CCP.)
  // non-text work (vision, voice/audio, image gen/edit) stays on Gemini. No-op when disabled. im lwk waiting for deepseek-v4-vision. its gonna be GREAT.
  initDeepseek(config);
  if (config.deepseek?.enabled) {
    logger.info(`DeepSeek mode ON — text via "${config.deepseek.models?.chat ?? 'deepseek-v4-flash'}"; non-text (vision/voice/image) stays on Gemini.`);
  }
  // Moderation module (optional): agentic admin tools for managing the server, gated to bot admins.
  if (config.moderation?.enabled) {
    initModerationLog(config);
    logger.info(
      `Moderation module ON — agentic admin tools available to ${(config.discord.adminIds ?? []).length} admin(s)` +
        `${config.moderation.allowDiscordAdmins ? ' + Discord administrators' : ''}.`,
    );
  }

  // Services (single instances shared across messages).
  const services = {
    affection: new AffectionService(config),
    memory: new MemoryService(config),
    media: new MediaService(config),
    personality: new PersonalityService(config),
    emoji: new EmojiService(config),
    artifacts: new ArtifactsService(config),
    mediaContext: new MediaContextService(config),
    block: new BlockService(config),
  };

  // yo these notes look SICK no wonder luaU larpers use --//
  // Moods: the bot's one global mood (self-chosen via the switch_mood tool), loaded from moods.json.
  services.moods = new MoodService(config);
  if (services.moods.enabled) {
    logger.info(`Moods enabled (${services.moods.list().length} moods).`);
  }

  // Leaderboard: ranks users by intr count + injects top-N rank into context.
  services.leaderboard = new LeaderboardService(config);

  const systemInstructionsText = readFileSync(config.paths.systemInstructions, 'utf8');
  const moods = services.moods.enabled ? services.moods.list() : null;
  const toolDeclarations = buildToolDeclarations(config, { moods });
  logger.debug(`Loaded ${toolDeclarations.length} tool declaration(s).`);

  const client = createClient();

  // Voice: log file + manager (needs the client). Attached to services so tools/commands reach it.
  if (config.voice?.enabled) {
    initVoiceLog(resolve(config.paths.root, config.voice.logFile ?? 'data/voice.log'));
    const mode = config.voice.mode ?? 'live';
    services.voice =
      mode === 'live'
        ? new LiveVoiceManager({ config, client, services, systemInstructionsText })
        : new VoiceManager({ config, client, services, systemInstructionsText });
    if (config.voice.music?.enabled !== false) {
      services.music = new MusicService({ config });
    }
    logger.info(`Voice enabled (${mode} mode${services.music ? ' + music' : ''}).`);
  }

  // Skills: the bot's self-authored plugins (skills/ folder). Loaded now, dispatched below.
  services.skills = new SkillsService(config);
  services.skills.attach({ client, config, services, logger });
  await services.skills.loadAll();
  if (services.skills.enabled) {
    // One listener per allowlisted event, all funneled through the service (per-skill try/catch
    // inside). Guards, matching the chat pipeline's: the configured guild ONLY (a null guild is a
    // DM — private content must not reach skill code), never the bot itself (greet-loops), and
    // never a blocked user (blocked means ignored everywhere, not just in chat).
    const inGuild = (g) => g?.id === config.discord.guildId;
    const allowed = (guild, userId) =>
      inGuild(guild) && userId !== client.user?.id && !services.block.isBlocked(userId);
    // interactionCreate is deliberately absent: it's routed from handlers/interactionCreate.js so
    // skill components inherit the same gates and can't shadow the bot's own buttons.
    const wire = {
      guildMemberAdd: (m) => allowed(m.guild, m.id) && services.skills.dispatch('guildMemberAdd', m),
      guildMemberRemove: (m) => allowed(m.guild, m.id) && services.skills.dispatch('guildMemberRemove', m),
      messageCreate: (m) => allowed(m.guild, m.author?.id) && services.skills.dispatch('messageCreate', m),
      messageReactionAdd: (r, u) => allowed(r.message?.guild, u?.id) && services.skills.dispatch('messageReactionAdd', r, u),
      voiceStateUpdate: (o, n) => allowed(n.guild, n.id) && services.skills.dispatch('voiceStateUpdate', o, n),
    };
    for (const [event, handler] of Object.entries(wire)) client.on(event, handler);
  }

  // Scheduler: polls the scheduled_messages table and delivers due messages (schedule_message tool).
  const scheduler = config.scheduler?.enabled === false ? null : createScheduler({ config, client });

  client.once(Events.ClientReady, async (c) => {
    logger.info(`Logged in as ${c.user.tag}. Serving guild ${config.discord.guildId}.`);
    scheduler?.start();
    // Set the guild display name (nickname) to match the active persona's file name.
    try {
      const guild = c.guilds.cache.get(config.discord.guildId) ?? (await c.guilds.fetch(config.discord.guildId));
      const me = guild.members.me ?? (await guild.members.fetchMe());
      if (me.nickname !== config.personaName) {
        await me.setNickname(config.personaName);
        logger.info(`Display name set to "${config.personaName}" (from persona file).`);
      }
    } catch (err) {
      logger.warn(`Could not set display name to "${config.personaName}": ${err.message} (needs the "Change Nickname" permission).`);
    }

    // Register guild slash commands (instant for a single guild, no global propagation wait).
    try {
      await c.application.commands.set(slashCommandData(), config.discord.guildId);
      logger.info('Slash commands registered for the guild.');
    } catch (err) {
      logger.warn(`Could not register slash commands: ${err.message} (re-invite the bot with the "applications.commands" scope).`);
    }

    // Leaderboard: prime the cached top-N now and refresh on a background interval so the
    // context-injected SERVER RANK stays current without anyone running !leaderboard.
    if (services.leaderboard) {
      try { services.leaderboard.refresh(); } catch (err) { logger.debug(`leaderboard prime failed: ${err.message}`); }
      const mins = config.leaderboard?.refreshIntervalMinutes ?? 10;
      setInterval(() => {
        try { services.leaderboard.refresh(); } catch (err) { logger.debug(`leaderboard refresh failed: ${err.message}`); }
      }, Math.max(1, mins) * 60_000).unref?.();
    }

    // Mood → Discord status: show the bot's current global mood as a "Playing <mood>" activity (which
    // renders reliably on the profile), synced on a short interval (catches self-switches,
    // forced-mood expiry, and divorces alike).
    if (services.moods.enabled) {
      let lastStatus = null;
      const syncMood = () => {
        try {
          const mood = services.moods.currentMood();
          if (!mood) return;
          const text = `${mood.emoji ? `${mood.emoji} ` : ''}${mood.name}`;
          if (text === lastStatus) return;
          lastStatus = text;
          c.user.setPresence({ activities: [{ name: text, type: ActivityType.Playing }], status: 'online' });
        } catch (err) { logger.debug(`mood presence sync failed: ${err.message}`); }
      };
      syncMood();
      setInterval(syncMood, 30_000).unref?.();
    }
  });

  const onMessage = createMessageHandler({
    config,
    client,
    services,
    systemInstructionsText,
    toolDeclarations,
  });
  client.on(Events.MessageCreate, onMessage);

  const onInteraction = createInteractionHandler({ config, client, services });
  client.on(Events.InteractionCreate, onInteraction);

  // Keep the process alive on unexpected errors — never crash on one bad event. (deepseek wrote this part)
  client.on(Events.Error, (err) => logger.error('Discord client error:', err.message));
  process.on('unhandledRejection', (reason) => logger.error('Unhandled rejection:', reason));
  process.on('uncaughtException', (err) => logger.error('Uncaught exception:', err.message));

  await client.login(config.discord.token);
}

main().catch((err) => {
  logger.error('Fatal boot error:', err);
  process.exit(1);
});
