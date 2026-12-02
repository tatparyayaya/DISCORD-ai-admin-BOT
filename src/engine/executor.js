import { classifyGeminiError } from '../ai/geminiClient.js';
import { buildSystemPrompt } from '../ai/systemPrompt.js';
import { buildGeminiToolDeclarations } from '../ai/toolSchemas.js';

const MAX_TOOL_ROUNDS = 10;

/**
 * Formats Discord.js / REST errors into clear human-readable explanations.
 * @param {any} error
 * @returns {string}
 */
export function formatDiscordError(error) {
  if (!error) return 'Unknown Discord API error.';
  const code = error.code;
  if (code === 50013) {
    return 'Discord denied permission (Missing Permissions or bot role hierarchy is too low).';
  }
  if (code === 50001) {
    return 'Bot lacks access to that channel or resource (Missing Access).';
  }
  if (code === 10003) return 'That channel no longer exists.';
  if (code === 10007) return 'That user is not a member of this server.';
  if (code === 10011) return 'That role no longer exists.';
  if (code === 50034) {
    return 'Discord only allows bulk deleting messages that are less than 14 days old.';
  }
  return error.message || String(error);
}

function extractResponseText(response) {
  if (!response) return '';
  if (typeof response.text === 'string' && response.text.trim()) {
    return response.text.trim();
  }
  const parts = response.candidates?.[0]?.content?.parts || [];
  return parts
    .filter((p) => typeof p.text === 'string')
    .map((p) => p.text)
    .join('\n')
    .trim();
}

/**
 * Orchestrates NLU via Gemini, validation, permission/hierarchy checks,
 * destructive confirmation gates, execution, verification, and memory updates.
 */
export class ActionExecutor {
  /**
   * @param {{
   *   geminiClient: import('../ai/geminiClient.js').GeminiClient,
   *   registry: import('../discord/actions/index.js').ActionRegistry,
   *   auth: import('../security/auth.js').AuthorizationService,
   *   memory: import('../memory/conversationStore.js').ConversationStore,
   *   confirmationManager: import('../security/confirmation.js').ConfirmationManager,
   *   auditLog: import('../security/auditLog.js').AuditLogger,
   *   tempChannels?: import('../discord/tempChannels.js').TemporaryChannelManager,
   *   logger?: { info: Function, warn: Function, error: Function, debug: Function },
   *   redactor?: { redact: (s: string) => string }
   * }} deps
   */
  constructor(deps) {
    this.gemini = deps.geminiClient;
    this.registry = deps.registry;
    this.auth = deps.auth;
    this.memory = deps.memory;
    this.confirmations = deps.confirmations || deps.confirmationManager;
    this.auditLog = deps.auditLog;
    this.tempChannels = deps.tempChannels;
    this.logger = deps.logger;
    this.redactor = deps.redactor;
    this.toolDeclarations = buildGeminiToolDeclarations(this.registry);
  }

  /**
   * Handles an authorized natural-language administrative request.
   *
   * @param {{
   *   guild: import('discord.js').Guild,
   *   channel: import('discord.js').TextBasedChannel,
   *   user: { id: string, displayName?: string, username?: string },
   *   userText: string,
   *   botUser: { id: string, username: string },
   *   sendConfirmationPrompt: (entry: object) => Promise<void>
   * }} req
   * @returns {Promise<{ replyText: string, confirmationsPosted: number }>}
   */
  async handleRequest(req) {
    if (!this.auth.isAuthorized(req.user.id)) {
      await this.auditLog.record({
        event: 'request_denied',
        guildId: req.guild?.id,
        channelId: req.channel?.id,
        userId: req.user?.id,
        status: 'denied',
        summary: 'Unauthorized user attempted administrative request',
      });
      return {
        replyText: 'Sorry, only the authorized owner can issue administrative commands.',
        confirmationsPosted: 0,
      };
    }

    const sessionKey = this.memory.makeKey(req.guild.id, req.channel.id, req.user.id);

    // Quick utility phrase to reset conversation context if requested
    if (/^(clear|reset)\s+(memory|context|history)$/i.test(req.userText.trim())) {
      this.memory.clear(sessionKey);
      return {
        replyText: 'Conversation memory for this channel has been cleared.',
        confirmationsPosted: 0,
      };
    }

    const sessionContext = this.memory.getContext(sessionKey);
    const systemInstruction = buildSystemPrompt({
      botName: req.botUser.username,
      botId: req.botUser.id,
      guildName: req.guild.name,
      guildId: req.guild.id,
      channelName: req.channel.name || 'channel',
      channelId: req.channel.id,
      userDisplayName: req.user.displayName || req.user.username || req.user.id,
      userId: req.user.id,
      entities: sessionContext.entities,
    });

    const contents = [
      ...sessionContext.turns.map((turn) => ({
        role: turn.role,
        parts: [{ text: turn.text }],
      })),
      {
        role: 'user',
        parts: [{ text: req.userText }],
      },
    ];

    const executedMutations = new Set();
    let confirmationsPosted = 0;
    let finalReply = '';

    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const { response } = await this.gemini.generateWithTools({
          contents,
          systemInstruction,
          functionDeclarations: this.toolDeclarations,
        });

        const functionCalls = response?.functionCalls || [];
        if (functionCalls.length === 0) {
          finalReply = extractResponseText(response);
          break;
        }

        const modelContent = response.candidates?.[0]?.content;
        if (modelContent) {
          contents.push(modelContent);
        } else {
          contents.push({
            role: 'model',
            parts: functionCalls.map((fc) => ({ functionCall: fc })),
          });
        }

        const functionResponseParts = [];

        for (const fc of functionCalls) {
          const outcome = await this.#runSingleToolCall({
            fc,
            req,
            sessionKey,
            executedMutations,
            onConfirmationCreated: () => {
              confirmationsPosted += 1;
            },
          });

          functionResponseParts.push({
            functionResponse: {
              name: fc.name,
              ...(fc.id ? { id: fc.id } : {}),
              response: outcome,
            },
          });
        }

        contents.push({
          role: 'user',
          parts: functionResponseParts,
        });
      }

      if (!finalReply) {
        finalReply =
          confirmationsPosted > 0
            ? 'Please use the Confirm or Cancel button above to proceed with the pending action.'
            : 'I reached the maximum number of consecutive steps for a single request. Please check what was completed and let me know how to proceed.';
      }
    } catch (err) {
      const classified = classifyGeminiError(err);
      this.logger?.error('AI execution failed', err);
      await this.auditLog.record({
        event: 'ai_error',
        guildId: req.guild.id,
        channelId: req.channel.id,
        userId: req.user.id,
        status: 'failed',
        error: err.message,
      });
      finalReply = classified.userMessage;
    }

    const safeReply = this.redactor ? this.redactor.redact(finalReply) : finalReply;
    this.memory.addTurn(sessionKey, 'user', req.userText);
    this.memory.addTurn(sessionKey, 'model', safeReply);

    return { replyText: safeReply, confirmationsPosted };
  }

  /**
   * Executes a previously confirmed destructive action after re-checking authorization and validation.
   *
   * @param {object} entry
   * @param {import('discord.js').Guild} guild
   * @param {import('discord.js').TextBasedChannel} channel
   * @returns {Promise<{ ok: boolean, result?: object, reason?: string }>}
   */
  async executeConfirmedAction(entry, guild, channel) {
    if (!this.auth.isAuthorized(entry.userId)) {
      return { ok: false, reason: 'User is no longer authorized.' };
    }

    const action = this.registry.get(entry.actionName);
    if (!action) {
      return { ok: false, reason: `Action "${entry.actionName}" is not registered.` };
    }

    const sessionKey = this.memory.makeKey(guild.id, entry.channelId, entry.userId);
    const actionCtx = {
      guild,
      channel,
      userId: entry.userId,
      auditLog: this.auditLog,
      tempChannels: this.tempChannels,
      remember: (patch) => this.memory.updateEntities(sessionKey, patch),
    };

    try {
      let resolved;
      if (typeof action.validate === 'function') {
        const val = await action.validate(entry.args, actionCtx);
        if (!val.ok) {
          await this.auditLog.record({
            event: 'confirmed_action_validation_failed',
            guildId: guild.id,
            channelId: entry.channelId,
            userId: entry.userId,
            action: entry.actionName,
            args: entry.args,
            status: 'failed',
            error: val.reason,
          });
          return { ok: false, reason: val.reason };
        }
        resolved = val.resolved;
      }

      const result = await action.execute(entry.args, actionCtx, resolved);
      await this.auditLog.record({
        event: 'confirmed_action_executed',
        guildId: guild.id,
        channelId: entry.channelId,
        userId: entry.userId,
        action: entry.actionName,
        args: entry.args,
        status: result?.ok ? 'success' : 'failed',
        summary: entry.summary,
      });

      this.memory.addTurn(
        sessionKey,
        'model',
        `Confirmed and executed "${entry.actionName}": ${JSON.stringify(result)}`
      );

      return { ok: Boolean(result?.ok ?? true), result };
    } catch (err) {
      const reason = formatDiscordError(err);
      await this.auditLog.record({
        event: 'confirmed_action_error',
        guildId: guild.id,
        channelId: entry.channelId,
        userId: entry.userId,
        action: entry.actionName,
        args: entry.args,
        status: 'failed',
        error: reason,
      });
      return { ok: false, reason };
    }
  }

  async #runSingleToolCall({
    fc,
    req,
    sessionKey,
    executedMutations,
    onConfirmationCreated,
  }) {
    const action = this.registry.get(fc.name);
    if (!action) {
      return { ok: false, error: `Unknown action: ${fc.name}` };
    }

    const args = fc.args && typeof fc.args === 'object' ? fc.args : {};
    const dedupKey = `${fc.name}:${JSON.stringify(args)}`;
    const isReadOnly = /^(get_|list_|find_)/.test(fc.name);

    if (!isReadOnly && executedMutations.has(dedupKey)) {
      return {
        ok: false,
        status: 'DUPLICATE_PREVENTED',
        reason: `Skipped duplicate execution of ${fc.name} with identical arguments in this turn.`,
      };
    }

    const actionCtx = {
      guild: req.guild,
      channel: req.channel,
      userId: req.user.id,
      auditLog: this.auditLog,
      tempChannels: this.tempChannels,
      remember: (patch) => this.memory.updateEntities(sessionKey, patch),
    };

    try {
      let resolved;
      if (typeof action.validate === 'function') {
        const val = await action.validate(args, actionCtx);
        if (!val.ok) {
          await this.auditLog.record({
            event: 'action_validation_failed',
            guildId: req.guild.id,
            channelId: req.channel.id,
            userId: req.user.id,
            action: fc.name,
            args,
            status: 'failed',
            error: val.reason,
          });
          return {
            ok: false,
            status: val.status || 'VALIDATION_FAILED',
            reason: val.reason,
            candidates: val.candidates,
          };
        }
        resolved = val.resolved;
      }

      const danger =
        typeof action.isDangerous === 'function'
          ? action.isDangerous(args, resolved)
          : false;

      if (danger && (danger === true || danger.dangerous)) {
        const summary =
          typeof danger === 'object' && danger.summary
            ? danger.summary
            : `Execute ${fc.name}`;
        const details = typeof danger === 'object' ? danger.details || [] : [];

        const entry = this.confirmations.create({
          guildId: req.guild.id,
          channelId: req.channel.id,
          userId: req.user.id,
          actionName: fc.name,
          args,
          summary,
          details,
          onExpire: async (expiredEntry) => {
            await this.auditLog.record({
              event: 'confirmation_expired',
              guildId: expiredEntry.guildId,
              channelId: expiredEntry.channelId,
              userId: expiredEntry.userId,
              action: expiredEntry.actionName,
              status: 'expired',
              summary: expiredEntry.summary,
            });
            if (expiredEntry.messageRef?.editable) {
              await expiredEntry.messageRef
                .edit({
                  content: 'Confirmation timed out. Action was not executed.',
                  embeds: [],
                  components: [],
                })
                .catch(() => null);
            }
          },
        });

        await req.sendConfirmationPrompt(entry);
        onConfirmationCreated();

        await this.auditLog.record({
          event: 'confirmation_requested',
          guildId: req.guild.id,
          channelId: req.channel.id,
          userId: req.user.id,
          action: fc.name,
          args,
          status: 'pending_confirmation',
          summary,
        });

        executedMutations.add(dedupKey);
        return {
          ok: false,
          status: 'CONFIRMATION_REQUIRED',
          confirmationId: entry.id,
          summary,
          message:
            'This is a destructive/high-impact action. Confirm/Cancel buttons have been sent to the owner; it has NOT been executed yet.',
        };
      }

      const result = await action.execute(args, actionCtx, resolved);
      if (!isReadOnly) {
        executedMutations.add(dedupKey);
      }

      await this.auditLog.record({
        event: 'action_executed',
        guildId: req.guild.id,
        channelId: req.channel.id,
        userId: req.user.id,
        action: fc.name,
        args,
        status: result?.ok === false ? 'failed' : 'success',
      });

      return result;
    } catch (err) {
      const reason = formatDiscordError(err);
      this.logger?.warn(`Action ${fc.name} threw error: ${reason}`);
      await this.auditLog.record({
        event: 'action_error',
        guildId: req.guild.id,
        channelId: req.channel.id,
        userId: req.user.id,
        action: fc.name,
        args,
        status: 'failed',
        error: reason,
      });
      return { ok: false, status: 'DISCORD_API_ERROR', reason };
    }
  }
}
