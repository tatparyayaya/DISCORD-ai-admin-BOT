/**
 * Manages temporary channels with automatic TTL expiration.
 * Note: Discord does not have a built-in temporary channel API for standard guild channels,
 * so the bot creates an official channel and schedules safe deletion after the requested duration.
 */
export class TemporaryChannelManager {
  constructor() {
    /** @type {Map<string, { timer: NodeJS.Timeout, expiresAt: number, channelId: string, guildId: string }>} */
    this.timers = new Map();
  }

  /**
   * Schedules automatic deletion of a temporary channel.
   * @param {import('discord.js').GuildBasedChannel} channel
   * @param {number} durationMinutes
   * @param {(channelId: string, err?: Error) => void} [onComplete]
   * @returns {{ expiresAt: number }}
   */
  schedule(channel, durationMinutes, onComplete) {
    const clampedMinutes = Math.max(1, Math.min(durationMinutes, 24 * 60));
    const ms = clampedMinutes * 60 * 1000;
    const expiresAt = Date.now() + ms;

    this.cancel(channel.id);

    const timer = setTimeout(async () => {
      this.timers.delete(channel.id);
      try {
        const fetched = await channel.guild.channels.fetch(channel.id).catch(() => null);
        if (fetched) {
          await fetched.delete(`Temporary channel expired after ${clampedMinutes} minute(s)`);
        }
        if (onComplete) onComplete(channel.id);
      } catch (err) {
        if (onComplete) onComplete(channel.id, err);
      }
    }, ms);

    if (typeof timer.unref === 'function') {
      timer.unref();
    }

    this.timers.set(channel.id, {
      timer,
      expiresAt,
      channelId: channel.id,
      guildId: channel.guildId,
    });

    return { expiresAt };
  }

  /**
   * Cancels a scheduled temporary channel deletion.
   * @param {string} channelId
   */
  cancel(channelId) {
    const existing = this.timers.get(channelId);
    if (existing) {
      clearTimeout(existing.timer);
      this.timers.delete(channelId);
    }
  }

  /**
   * Disposes all active timers on shutdown.
   */
  dispose() {
    for (const entry of this.timers.values()) {
      clearTimeout(entry.timer);
    }
    this.timers.clear();
  }
}
