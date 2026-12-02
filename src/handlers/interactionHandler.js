import { EmbedBuilder } from 'discord.js';

/**
 * Handles Confirm / Cancel button interactions for destructive operations.
 * Strictly enforces that only the authorized requester can confirm or cancel.
 *
 * @param {{
 *   confirmations: import('../security/confirmation.js').ConfirmationManager,
 *   executor: import('../engine/executor.js').ActionExecutor,
 *   auth: import('../security/auth.js').AuthorizationService,
 *   auditLog: import('../security/auditLog.js').AuditLogger,
 *   logger: { info: Function, warn: Function, error: Function }
 * }} deps
 */
export function createInteractionHandler(deps) {
  return async function onInteractionCreate(interaction) {
    try {
      if (!interaction.isButton()) return;

      const parsed = deps.confirmations.parseCustomId(interaction.customId);
      if (!parsed) return;

      if (!deps.auth.isAuthorized(interaction.user.id)) {
        await interaction.reply({
          content: 'Access denied: only the authorized owner can confirm or cancel administrative actions.',
          ephemeral: true,
        });
        return;
      }

      const claim = deps.confirmations.claim(parsed.id, interaction.user.id, parsed.decision);
      if (!claim.ok) {
        const messageByReason = {
          NOT_FOUND: 'This confirmation prompt is no longer active or has already been processed.',
          UNAUTHORIZED: 'Only the authorized owner who initiated this request can confirm or cancel it.',
          EXPIRED: 'This confirmation prompt has expired. Please issue the request again if needed.',
          ALREADY_PROCESSED: 'This action has already been processed.',
        };
        await interaction.reply({
          content: messageByReason[claim.reason] || 'Unable to process confirmation.',
          ephemeral: true,
        });
        return;
      }

      const { entry } = claim;

      if (parsed.decision === 'cancel') {
        await deps.auditLog.record({
          event: 'confirmation_cancelled',
          guildId: entry.guildId,
          channelId: entry.channelId,
          userId: entry.userId,
          action: entry.actionName,
          status: 'cancelled',
          summary: entry.summary,
        });

        const cancelEmbed = new EmbedBuilder()
          .setColor(0x95a5a6)
          .setTitle('Action Cancelled')
          .setDescription(`Cancelled: ${entry.summary}`)
          .setTimestamp();

        await interaction.update({ embeds: [cancelEmbed], components: [] });
        return;
      }

      // Immediately lock buttons while executing
      const workingEmbed = new EmbedBuilder()
        .setColor(0x5865f2)
        .setTitle('Executing Confirmed Action...')
        .setDescription(entry.summary)
        .setTimestamp();

      await interaction.update({ embeds: [workingEmbed], components: [] });

      const outcome = await deps.executor.executeConfirmedAction(
        entry,
        interaction.guild,
        interaction.channel
      );

      if (outcome.ok) {
        const successEmbed = new EmbedBuilder()
          .setColor(0x57f287)
          .setTitle('Action Completed')
          .setDescription(`Successfully executed: ${entry.summary}`)
          .setTimestamp();

        await interaction.editReply({ embeds: [successEmbed], components: [] });
      } else {
        const failEmbed = new EmbedBuilder()
          .setColor(0xed4245)
          .setTitle('Action Failed')
          .setDescription(`Could not complete: ${entry.summary}\n\n**Reason:** ${outcome.reason}`)
          .setTimestamp();

        await interaction.editReply({ embeds: [failEmbed], components: [] });
      }
    } catch (err) {
      deps.logger.error('Error handling confirmation interaction', err);
      if (!interaction.replied && !interaction.deferred) {
        await interaction
          .reply({
            content: 'An error occurred while handling that confirmation.',
            ephemeral: true,
          })
          .catch(() => null);
      }
    }
  };
}
