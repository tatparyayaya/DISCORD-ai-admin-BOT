import { Client, GatewayIntentBits, Partials } from 'discord.js';

/**
 * Creates a configured Discord.js v14 client with the Gateway Intents
 * required for mention-based AI server administration.
 *
 * Privileged Intents required in Discord Developer Portal:
 * - Server Members Intent (GuildMembers) -> find members, inspect roles, manage members
 * - Message Content Intent (MessageContent) -> read messages that mention/reply to the bot
 *
 * @returns {Client}
 */
export function createDiscordClient() {
  return new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildModeration,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildVoiceStates,
    ],
    partials: [Partials.Channel, Partials.Message, Partials.GuildMember],
  });
}
