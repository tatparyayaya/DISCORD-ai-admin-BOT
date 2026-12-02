import crypto from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
} from 'discord.js';

export const CONFIRM_PREFIX = 'aiadmin_confirm:';
export const CANCEL_PREFIX = 'aiadmin_cancel:';

/**
 * Manages pending confirmations for destructive or high-impact Discord actions.
 * Enforces single-execution atomicity and strict requester/owner verification.
 */
export class ConfirmationManager {
  /**
   * @param {{ timeoutMs?: number }} [options]
   */
  constructor(options = {}) {
    this.timeoutMs = options.timeoutMs ?? 120_000;
    /** @type {Map<string, object>} */
    this.pending = new Map();
  }

  /**
   * Registers a pending destructive action request.
   *
   * @param {{
   *   guildId: string,
   *   channelId: string,
   *   userId: string,
   *   actionName: string,
   *   args: Record<string, unknown>,
   *   summary: string,
   *   details?: string[],
   *   onExpire?: (entry: object) => Promise<void> | void
   * }} request
   * @returns {object}
   */
  create(request) {
    const id = crypto.randomBytes(8).toString('hex');
    const now = Date.now();
    const expiresAt = now + this.timeoutMs;

    const entry = {
      id,
      guildId: request.guildId,
      channelId: request.channelId,
      userId: request.userId,
      actionName: request.actionName,
      args: request.args,
      summary: request.summary,
      details: request.details || [],
      createdAt: now,
      expiresAt,
      status: 'pending',
      messageRef: null,
      timer: null,
    };

    entry.timer = setTimeout(async () => {
      if (entry.status !== 'pending') return;
      entry.status = 'expired';
      this.pending.delete(id);
      if (request.onExpire) {
        try {
          await request.onExpire(entry);
        } catch {
          // Ignore expiration UI update errors
        }
      }
    }, this.timeoutMs);

    // Prevent timer from keeping Node process alive during shutdown/tests
    if (typeof entry.timer.unref === 'function') {
      entry.timer.unref();
    }

    this.pending.set(id, entry);
    return entry;
  }

  /**
   * Builds the Discord message payload (Embed + Confirm/Cancel buttons) for a pending request.
   * @param {object} entry
   * @returns {{ embeds: EmbedBuilder[], components: ActionRowBuilder[] }}
   */
  buildPromptPayload(entry) {
    const seconds = Math.round((entry.expiresAt - Date.now()) / 1000);
    const descriptionLines = [
      `**Action:** ${entry.summary}`,
      ...(entry.details.length > 0 ? ['', ...entry.details] : []),
      '',
      `Only <@${entry.userId}> can confirm or cancel this request. Expires in **${Math.max(1, seconds)}s**.`,
    ];

    const embed = new EmbedBuilder()
      .setColor(0xfee75c)
      .setTitle('Confirmation Required')
      .setDescription(descriptionLines.join('\n'))
      .setFooter({ text: `Confirmation ID: ${entry.id}` })
      .setTimestamp();

    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`${CONFIRM_PREFIX}${entry.id}`)
        .setLabel('Confirm')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`${CANCEL_PREFIX}${entry.id}`)
        .setLabel('Cancel')
        .setStyle(ButtonStyle.Secondary)
    );

    return { embeds: [embed], components: [row] };
  }

  /**
   * Parses a button customId. Returns null if not a confirmation button.
   * @param {string} customId
   * @returns {{ decision: 'confirm'|'cancel', id: string } | null}
   */
  parseCustomId(customId) {
    if (typeof customId !== 'string') return null;
    if (customId.startsWith(CONFIRM_PREFIX)) {
      return { decision: 'confirm', id: customId.slice(CONFIRM_PREFIX.length) };
    }
    if (customId.startsWith(CANCEL_PREFIX)) {
      return { decision: 'cancel', id: customId.slice(CANCEL_PREFIX.length) };
    }
    return null;
  }

  /**
   * Attempts to claim and resolve a pending confirmation atomically.
   *
   * @param {string} id
   * @param {string} actorUserId
   * @param {'confirm'|'cancel'} decision
   * @returns {{
   *   ok: boolean,
   *   reason?: 'NOT_FOUND'|'UNAUTHORIZED'|'EXPIRED'|'ALREADY_PROCESSED',
   *   entry?: object
   * }}
   */
  claim(id, actorUserId, decision) {
    const entry = this.pending.get(id);
    if (!entry) {
      return { ok: false, reason: 'NOT_FOUND' };
    }

    if (entry.userId !== actorUserId) {
      return { ok: false, reason: 'UNAUTHORIZED', entry };
    }

    if (Date.now() > entry.expiresAt) {
      this.#cleanup(id, entry, 'expired');
      return { ok: false, reason: 'EXPIRED', entry };
    }

    if (entry.status !== 'pending') {
      return { ok: false, reason: 'ALREADY_PROCESSED', entry };
    }

    const nextStatus = decision === 'confirm' ? 'confirmed' : 'cancelled';
    this.#cleanup(id, entry, nextStatus);
    return { ok: true, entry };
  }

  #cleanup(id, entry, status) {
    entry.status = status;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    this.pending.delete(id);
  }

  /**
   * Clears all pending timers (used on graceful shutdown).
   */
  dispose() {
    for (const [id, entry] of this.pending.entries()) {
      this.#cleanup(id, entry, 'expired');
    }
  }
}
