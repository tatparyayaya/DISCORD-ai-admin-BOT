/**
 * Splits a long Discord response into <= maxLen chunks, preferring newline boundaries.
 * @param {string} text
 * @param {number} [maxLen=1950]
 * @returns {string[]}
 */
export function splitDiscordMessage(text, maxLen = 1950) {
  const clean = String(text || '').trim();
  if (!clean) return ['Done.'];
  if (clean.length <= maxLen) return [clean];

  const chunks = [];
  let remaining = clean;
  while (remaining.length > maxLen) {
    let splitIdx = remaining.lastIndexOf('\n', maxLen);
    if (splitIdx < Math.floor(maxLen * 0.4)) {
      splitIdx = remaining.lastIndexOf(' ', maxLen);
    }
    if (splitIdx < Math.floor(maxLen * 0.4)) {
      splitIdx = maxLen;
    }
    chunks.push(remaining.slice(0, splitIdx).trim());
    remaining = remaining.slice(splitIdx).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

/**
 * Strips the bot's own <@id> / <@!id> mention from the user's message text.
 * @param {string} content
 * @param {string} botId
 * @returns {string}
 */
export function extractPromptFromMessage(content, botId) {
  if (!content) return '';
  const mentionRegex = new RegExp(`<@!?${botId}>`, 'g');
  return content.replace(mentionRegex, '').trim();
}

/**
 * Creates the Discord `messageCreate` handler for mention-based and reply-based conversations.
 *
 * @param {{
 *   client: import('discord.js').Client,
 *   executor: import('../engine/executor.js').ActionExecutor,
 *   auth: import('../security/auth.js').AuthorizationService,
 *   confirmations: import('../security/confirmation.js').ConfirmationManager,
 *   config: { notifyUnauthorized: boolean },
 *   logger: { info: Function, warn: Function, error: Function, debug: Function }
 * }} deps
 */
export function createMessageHandler(deps) {
  const processedIds = new Set();

  return async function onMessageCreate(message) {
    try {
      if (!message || message.author?.bot || message.system) return;

      const botUser = deps.client.user;
      if (!botUser) return;

      if (processedIds.has(message.id)) return;

      // Determine whether the message explicitly mentions the bot OR replies directly to a bot message
      const explicitlyMentionsBot =
        message.mentions?.users?.has(botUser.id) ||
        new RegExp(`<@!?${botUser.id}>`).test(message.content || '');

      let isReplyToBot = false;
      if (!explicitlyMentionsBot && message.reference?.messageId) {
        const refMsg = await message.fetchReference().catch(() => null);
        if (refMsg?.author?.id === botUser.id) {
          isReplyToBot = true;
        }
      }

      if (!explicitlyMentionsBot && !isReplyToBot) {
        return;
      }

      // Track processed ID to avoid duplicate execution on gateway replay
      processedIds.add(message.id);
      if (processedIds.size > 500) {
        const oldest = processedIds.values().next().value;
        processedIds.delete(oldest);
      }

      if (!message.guild) {
        await message
          .reply('Please mention me inside a Discord server channel so I know which server to manage.')
          .catch(() => null);
        return;
      }

      if (!deps.auth.isAuthorized(message.author.id)) {
        if (deps.config.notifyUnauthorized) {
          await message
            .reply({
              content: 'Sorry, only the authorized bot owner can execute server administration requests.',
              allowedMentions: { repliedUser: false },
            })
            .catch(() => null);
        }
        return;
      }

      let userText = extractPromptFromMessage(message.content, botUser.id);

      // Append attachment URLs safely (for tasks like "set server icon to this attached image")
      if (message.attachments?.size > 0) {
        const attachmentNotes = Array.from(message.attachments.values())
          .slice(0, 3)
          .map((att) => `[Attached file "${att.name}": ${att.url}]`);
        userText = [userText, ...attachmentNotes].filter(Boolean).join('\n');
      }

      if (!userText) {
        await message.reply({
          content: 'Hi! Mention me with what you want to do on this server.',
          allowedMentions: { repliedUser: false },
        });
        return;
      }

      await message.channel.sendTyping().catch(() => null);

      const { replyText } = await deps.executor.handleRequest({
        guild: message.guild,
        channel: message.channel,
        user: {
          id: message.author.id,
          displayName: message.member?.displayName || message.author.globalName || message.author.username,
          username: message.author.username,
        },
        userText,
        botUser: {
          id: botUser.id,
          username: botUser.username,
        },
        sendConfirmationPrompt: async (entry) => {
          const payload = deps.confirmations.buildPromptPayload(entry);
          const promptMsg = await message.channel.send(payload);
          entry.messageRef = promptMsg;
        },
      });

      const chunks = splitDiscordMessage(replyText);
      for (let i = 0; i < chunks.length; i++) {
        if (i === 0) {
          await message.reply({
            content: chunks[i],
            allowedMentions: { repliedUser: false },
          });
        } else {
          await message.channel.send(chunks[i]);
        }
      }
    } catch (err) {
      deps.logger.error('Unhandled error in messageCreate handler', err);
      await message
        .reply({
          content: 'I encountered an unexpected error while processing your request.',
          allowedMentions: { repliedUser: false },
        })
        .catch(() => null);
    }
  };
}
