import { Events } from 'discord.js';
import { loadConfig } from './config/env.js';
import { Logger, SecretRedactor } from './utils/logger.js';
import { AuthorizationService } from './security/auth.js';
import { AuditLogger } from './security/auditLog.js';
import { ConfirmationManager } from './security/confirmation.js';
import { ConversationStore } from './memory/conversationStore.js';
import { createDiscordClient } from './discord/client.js';
import { ActionRegistry } from './discord/actions/index.js';
import { TemporaryChannelManager } from './discord/tempChannels.js';
import { GeminiClient } from './ai/geminiClient.js';
import { ActionExecutor } from './engine/executor.js';
import { createMessageHandler } from './handlers/messageHandler.js';
import { createInteractionHandler } from './handlers/interactionHandler.js';

async function main() {
  const config = loadConfig();

  const redactor = new SecretRedactor([config.discordToken, config.geminiApiKey]);
  const logger = new Logger({ level: config.logLevel, redactor });

  const auth = new AuthorizationService(
    {
      ownerId: config.ownerId,
      authorizedUserIds: config.envAuthorizedIds || config.authorizedUserIds,
      ownerFilePath: config.ownerFilePath,
    },
    logger
  );
  logger.info(
    `Authorized owner IDs synced (${auth.getAuthorizedUserIds().length}): ${auth.getAuthorizedUserIds().join(', ')}`
  );
  const auditLog = new AuditLogger({ redactor });
  const confirmations = new ConfirmationManager({
    timeoutMs: config.confirmationTimeoutMs,
  });
  const memory = new ConversationStore({
    maxTurns: config.maxMemoryTurns,
  });
  await memory.load();

  const tempChannels = new TemporaryChannelManager();
  const registry = new ActionRegistry();
  const geminiClient = new GeminiClient({
    apiKey: config.geminiApiKey,
    model: config.geminiModel,
    fallbackModels: config.geminiFallbackModels,
    logger,
  });

  const executor = new ActionExecutor({
    geminiClient,
    registry,
    auth,
    memory,
    confirmations,
    auditLog,
    tempChannels,
    logger,
    redactor,
  });

  const client = createDiscordClient();

  client.once(Events.ClientReady, (readyClient) => {
    logger.info(
      `AI Discord Admin Bot online as ${readyClient.user.tag} (${readyClient.user.id}) | ` +
        `Guilds: ${readyClient.guilds.cache.size} | Actions registered: ${registry.list().length}`
    );
  });

  client.on(
    Events.MessageCreate,
    createMessageHandler({
      client,
      executor,
      auth,
      confirmations,
      config,
      logger,
    })
  );

  client.on(
    Events.InteractionCreate,
    createInteractionHandler({
      confirmations,
      executor,
      auth,
      auditLog,
      logger,
    })
  );

  client.on(Events.Error, (err) => logger.error('Discord client error', err));
  client.on(Events.Warn, (msg) => logger.warn(`Discord warning: ${msg}`));

  let shuttingDown = false;
  async function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Received ${signal}, shutting down cleanly...`);
    confirmations.dispose();
    tempChannels.dispose();
    await memory.flush();
    client.destroy();
    process.exit(0);
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (err) => logger.error('Unhandled rejection', err));

  await client.login(config.discordToken);
}

main().catch((err) => {
  console.error('Fatal startup error:', err.message);
  if (/disallowed intent/i.test(err.message || '')) {
    console.error(
      '\nFix: Open Discord Developer Portal -> Your App -> Bot -> Privileged Gateway Intents,\n' +
        'enable BOTH "Server Members Intent" and "Message Content Intent", click Save Changes, and restart.\n'
    );
  }
  process.exit(1);
});
