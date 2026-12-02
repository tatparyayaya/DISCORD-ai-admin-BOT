import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import {
  checkBotPermissions,
  checkRoleHierarchy,
} from '../../security/permissions.js';
import { formatHexColor, parseColor } from '../../utils/colors.js';
import { CRITICAL_PERMISSIONS, resolvePermissions } from '../permissionsMap.js';
import { ensureRolesLoaded, resolveMember, resolveRole } from '../resolvers.js';

export const roleActions = [
  {
    name: 'list_roles',
    description:
      'Display all server roles ordered by hierarchy position along with their colors, member counts, and permissions.',
    parameters: {
      type: 'OBJECT',
      properties: {
        includeEveryone: {
          type: 'BOOLEAN',
          description: 'Include @everyone role (default: true).',
        },
      },
    },
    async execute(args, ctx) {
      let roles = await ensureRolesLoaded(ctx.guild);
      if (args.includeEveryone === false) {
        roles = roles.filter((r) => r.id !== ctx.guild.id);
      }

      roles.sort((a, b) => b.position - a.position);

      return {
        ok: true,
        count: roles.length,
        roles: roles.map((r) => ({
          id: r.id,
          name: r.name,
          position: r.position,
          color: formatHexColor(r.color),
          hoist: r.hoist,
          mentionable: r.mentionable,
          managed: r.managed,
          memberCount: r.members?.size ?? 0,
          permissions: r.permissions.toArray(),
        })),
      };
    },
  },

  {
    name: 'get_role_info',
    description: 'Get detailed permissions and member list for a specific role.',
    parameters: {
      type: 'OBJECT',
      properties: {
        role: { type: 'STRING', description: 'Role name, <@&id> mention, or ID.' },
      },
      required: ['role'],
    },
    async validate(args, ctx) {
      return resolveRole(ctx.guild, args.role);
    },
    async execute(_args, _ctx, resolved) {
      const r = resolved.role;
      const members = Array.from(r.members?.values() || []);
      return {
        ok: true,
        role: {
          id: r.id,
          name: r.name,
          position: r.position,
          color: formatHexColor(r.color),
          hoist: r.hoist,
          mentionable: r.mentionable,
          managed: r.managed,
          permissions: r.permissions.toArray(),
          memberCount: members.length,
          members: members.slice(0, 50).map((m) => ({
            id: m.id,
            displayName: m.displayName,
            username: m.user?.username,
          })),
        },
      };
    },
  },

  {
    name: 'create_role',
    description:
      'Create a new server role with optional color, hoist, mentionable, and permissions (supports preset names like "moderator", "vip", "member", or explicit Discord permission flags).',
    parameters: {
      type: 'OBJECT',
      properties: {
        name: { type: 'STRING', description: 'Role name.' },
        color: {
          type: 'STRING',
          description: 'Color name (e.g., "blue", "red", "gold", "neela") or hex (#3498db).',
        },
        hoist: { type: 'BOOLEAN', description: 'Display role separately in member sidebar.' },
        mentionable: { type: 'BOOLEAN', description: 'Allow anyone to mention this role.' },
        permissions: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Permission names or presets (e.g. ["moderator"] or ["KickMembers", "ManageMessages"]).',
        },
        reason: { type: 'STRING', description: 'Audit log reason.' },
      },
      required: ['name'],
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.ManageRoles,
      ]);
      if (!permCheck.ok) return permCheck;

      let parsedColor = null;
      if (args.color !== undefined && args.color !== '') {
        parsedColor = parseColor(args.color);
        if (parsedColor === null) {
          return {
            ok: false,
            reason: `Could not recognize color "${args.color}". Provide a color name (e.g. blue, red, gold) or hex code (#3498DB).`,
          };
        }
      }

      const permRes = resolvePermissions(args.permissions || []);
      if (permRes.unknown.length > 0) {
        return {
          ok: false,
          reason: `Unknown permission(s): ${permRes.unknown.join(', ')}.`,
        };
      }

      return {
        ok: true,
        resolved: {
          parsedColor,
          permKeys: permRes.keys,
          bitflags: permRes.bitflags,
        },
      };
    },
    isDangerous(args, resolved) {
      if (resolved.permKeys.includes('Administrator')) {
        return {
          dangerous: true,
          summary: `Create role **${args.name}** with full **Administrator** permission`,
          details: ['Administrator grants unrestricted access to all server settings and channels.'],
        };
      }
      return false;
    },
    async execute(args, ctx, resolved) {
      const options = {
        name: String(args.name).trim(),
        reason: args.reason || `AI Admin role create by ${ctx.userId}`,
      };
      if (resolved.parsedColor !== null) options.color = resolved.parsedColor;
      if (args.hoist !== undefined) options.hoist = Boolean(args.hoist);
      if (args.mentionable !== undefined) options.mentionable = Boolean(args.mentionable);
      if (resolved.bitflags.length > 0) options.permissions = resolved.bitflags;

      const role = await ctx.guild.roles.create(options);

      ctx.remember?.({
        lastCreatedRole: { id: role.id, name: role.name },
        lastReferencedRole: { id: role.id, name: role.name },
      });

      return {
        ok: true,
        role: {
          id: role.id,
          name: role.name,
          color: formatHexColor(role.color),
          position: role.position,
          hoist: role.hoist,
          mentionable: role.mentionable,
          permissions: role.permissions.toArray(),
        },
      };
    },
  },

  {
    name: 'create_multiple_roles',
    description: 'Create multiple roles in a single request.',
    parameters: {
      type: 'OBJECT',
      properties: {
        roles: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              name: { type: 'STRING' },
              color: { type: 'STRING' },
              hoist: { type: 'BOOLEAN' },
              mentionable: { type: 'BOOLEAN' },
              permissions: { type: 'ARRAY', items: { type: 'STRING' } },
            },
            required: ['name'],
          },
          description: 'List of role definitions to create (max 20).',
        },
      },
      required: ['roles'],
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.ManageRoles,
      ]);
      if (!permCheck.ok) return permCheck;

      if (!Array.isArray(args.roles) || args.roles.length === 0) {
        return { ok: false, reason: 'Provide at least one role definition.' };
      }
      if (args.roles.length > 20) {
        return { ok: false, reason: 'Batch role creation is capped at 20 roles at a time.' };
      }

      const prepared = [];
      let grantsAdmin = false;
      for (const spec of args.roles) {
        const color = spec.color ? parseColor(spec.color) : null;
        if (spec.color && color === null) {
          return { ok: false, reason: `Invalid color "${spec.color}" for role "${spec.name}".` };
        }
        const permRes = resolvePermissions(spec.permissions || []);
        if (permRes.unknown.length > 0) {
          return {
            ok: false,
            reason: `Unknown permission(s) for role "${spec.name}": ${permRes.unknown.join(', ')}.`,
          };
        }
        if (permRes.keys.includes('Administrator')) grantsAdmin = true;
        prepared.push({
          name: String(spec.name).trim(),
          color,
          hoist: spec.hoist,
          mentionable: spec.mentionable,
          bitflags: permRes.bitflags,
          permKeys: permRes.keys,
        });
      }

      return { ok: true, resolved: { prepared, grantsAdmin } };
    },
    isDangerous(_args, resolved) {
      if (resolved.grantsAdmin) {
        return {
          dangerous: true,
          summary: `Create ${resolved.prepared.length} role(s) including **Administrator** permissions`,
        };
      }
      return false;
    },
    async execute(_args, ctx, resolved) {
      const created = [];
      const failed = [];

      for (const spec of resolved.prepared) {
        try {
          const opts = {
            name: spec.name,
            reason: `AI Admin batch role create by ${ctx.userId}`,
          };
          if (spec.color !== null) opts.color = spec.color;
          if (spec.hoist !== undefined) opts.hoist = Boolean(spec.hoist);
          if (spec.mentionable !== undefined) opts.mentionable = Boolean(spec.mentionable);
          if (spec.bitflags.length > 0) opts.permissions = spec.bitflags;

          const role = await ctx.guild.roles.create(opts);
          created.push({ id: role.id, name: role.name, color: formatHexColor(role.color) });
        } catch (err) {
          failed.push({ name: spec.name, error: err.message });
        }
      }

      if (created.length > 0) {
        const last = created[created.length - 1];
        ctx.remember?.({ lastCreatedRole: last, lastReferencedRole: last });
      }

      return { ok: created.length > 0, createdCount: created.length, created, failed };
    },
  },

  {
    name: 'edit_role',
    description:
      'Edit an existing role: rename, change color, hoist, mentionable, add/remove/set permissions, or change hierarchy position.',
    parameters: {
      type: 'OBJECT',
      properties: {
        role: { type: 'STRING', description: 'Role name, <@&id>, or ID.' },
        name: { type: 'STRING', description: 'New role name.' },
        color: { type: 'STRING', description: 'New color name or hex code (e.g., "blue", "#3498DB").' },
        hoist: { type: 'BOOLEAN', description: 'Display separately in sidebar.' },
        mentionable: { type: 'BOOLEAN', description: 'Allow mentioning.' },
        setPermissions: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Replace all role permissions with this list/preset.',
        },
        addPermissions: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Add permissions to existing role permissions.',
        },
        removePermissions: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Remove permissions from existing role permissions.',
        },
        position: { type: 'INTEGER', description: 'New role hierarchy position.' },
        reason: { type: 'STRING', description: 'Audit log reason.' },
      },
      required: ['role'],
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.ManageRoles,
      ]);
      if (!permCheck.ok) return permCheck;

      const roleRes = await resolveRole(ctx.guild, args.role);
      if (!roleRes.ok) return roleRes;
      const role = roleRes.role;

      // @everyone permissions can be edited, but not name/color/position/managed
      const isEveryone = role.id === ctx.guild.id;
      if (!isEveryone) {
        const hierarchyCheck = await checkRoleHierarchy(ctx.guild, role, 'edit');
        if (!hierarchyCheck.ok) return hierarchyCheck;
      }

      const patch = {};
      if (args.name !== undefined && !isEveryone) patch.name = String(args.name).trim();
      if (args.hoist !== undefined && !isEveryone) patch.hoist = Boolean(args.hoist);
      if (args.mentionable !== undefined && !isEveryone) {
        patch.mentionable = Boolean(args.mentionable);
      }

      if (args.color !== undefined && !isEveryone) {
        const parsed = parseColor(args.color);
        if (parsed === null) {
          return { ok: false, reason: `Unrecognized color "${args.color}".` };
        }
        patch.color = parsed;
      }

      let criticalChanged = false;
      const addedCritical = [];

      if (args.setPermissions || args.addPermissions || args.removePermissions) {
        let nextBitfield = new PermissionsBitField(role.permissions);

        if (args.setPermissions) {
          const parsed = resolvePermissions(args.setPermissions);
          if (parsed.unknown.length > 0) {
            return { ok: false, reason: `Unknown permission(s): ${parsed.unknown.join(', ')}.` };
          }
          nextBitfield = new PermissionsBitField(parsed.bitflags);
          for (const k of parsed.keys) {
            if (CRITICAL_PERMISSIONS.has(k) && !role.permissions.has(PermissionFlagsBits[k])) {
              addedCritical.push(k);
            }
          }
        }

        if (args.addPermissions) {
          const parsed = resolvePermissions(args.addPermissions);
          if (parsed.unknown.length > 0) {
            return { ok: false, reason: `Unknown permission(s): ${parsed.unknown.join(', ')}.` };
          }
          nextBitfield.add(parsed.bitflags);
          for (const k of parsed.keys) {
            if (CRITICAL_PERMISSIONS.has(k)) addedCritical.push(k);
          }
        }

        if (args.removePermissions) {
          const parsed = resolvePermissions(args.removePermissions);
          if (parsed.unknown.length > 0) {
            return { ok: false, reason: `Unknown permission(s): ${parsed.unknown.join(', ')}.` };
          }
          nextBitfield.remove(parsed.bitflags);
        }

        patch.permissions = nextBitfield.bitfield;
        if (isEveryone && addedCritical.length > 0) criticalChanged = true;
        if (addedCritical.includes('Administrator')) criticalChanged = true;
      }

      if (args.position !== undefined && !isEveryone) {
        const me = ctx.guild.members.me;
        if (me && Number(args.position) >= me.roles.highest.position) {
          return {
            ok: false,
            reason: `Cannot move "${role.name}" to position ${args.position} because it is at or above my highest role position (${me.roles.highest.position}).`,
          };
        }
        patch.position = Number(args.position);
      }

      if (Object.keys(patch).length === 0) {
        return { ok: false, reason: 'No valid role updates were specified.' };
      }

      return { ok: true, resolved: { role, patch, criticalChanged, addedCritical } };
    },
    isDangerous(_args, resolved) {
      if (resolved.criticalChanged) {
        return {
          dangerous: true,
          summary: `Grant critical permission(s) (${resolved.addedCritical.join(', ')}) to **${resolved.role.name}**`,
          details: ['This elevates server-wide security permissions.'],
        };
      }
      return false;
    },
    async execute(args, ctx, resolved) {
      const updated = await resolved.role.edit({
        ...resolved.patch,
        reason: args.reason || `AI Admin role edit by ${ctx.userId}`,
      });

      ctx.remember?.({ lastReferencedRole: { id: updated.id, name: updated.name } });

      return {
        ok: true,
        role: {
          id: updated.id,
          name: updated.name,
          color: formatHexColor(updated.color),
          position: updated.position,
          hoist: updated.hoist,
          mentionable: updated.mentionable,
          permissions: updated.permissions.toArray(),
        },
      };
    },
  },

  {
    name: 'reorder_roles',
    description:
      'Reorder role hierarchy positions. Supply roles ordered from highest to lowest (all must be below the bot’s highest role).',
    parameters: {
      type: 'OBJECT',
      properties: {
        rolesHighestToLowest: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Role names or IDs ordered from highest desired position to lowest.',
        },
      },
      required: ['rolesHighestToLowest'],
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.ManageRoles,
      ]);
      if (!permCheck.ok) return permCheck;

      if (!Array.isArray(args.rolesHighestToLowest) || args.rolesHighestToLowest.length < 2) {
        return { ok: false, reason: 'Provide at least 2 roles in rolesHighestToLowest.' };
      }

      const roles = [];
      for (const q of args.rolesHighestToLowest) {
        const res = await resolveRole(ctx.guild, q);
        if (!res.ok) return res;
        const hier = await checkRoleHierarchy(ctx.guild, res.role, 'reorder');
        if (!hier.ok) return hier;
        roles.push(res.role);
      }

      return { ok: true, resolved: { roles } };
    },
    async execute(_args, ctx, resolved) {
      const me = ctx.guild.members.me;
      const maxPos = Math.max(1, (me?.roles?.highest?.position ?? 2) - 1);
      const count = resolved.roles.length;

      const positions = resolved.roles.map((r, idx) => ({
        role: r.id,
        position: Math.max(1, maxPos - idx),
      }));

      await ctx.guild.roles.setPositions(positions);
      return {
        ok: true,
        reordered: resolved.roles.map((r, idx) => ({
          id: r.id,
          name: r.name,
          targetPosition: Math.max(1, maxPos - idx),
          rank: idx + 1,
          total: count,
        })),
      };
    },
  },

  {
    name: 'delete_role',
    description:
      'Permanently delete a Discord role. This is destructive and always requires owner confirmation.',
    parameters: {
      type: 'OBJECT',
      properties: {
        role: { type: 'STRING', description: 'Role name, <@&id>, or ID.' },
        reason: { type: 'STRING', description: 'Audit log reason.' },
      },
      required: ['role'],
    },
    async validate(args, ctx) {
      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.ManageRoles,
      ]);
      if (!permCheck.ok) return permCheck;

      const roleRes = await resolveRole(ctx.guild, args.role);
      if (!roleRes.ok) return roleRes;

      const hier = await checkRoleHierarchy(ctx.guild, roleRes.role, 'delete');
      if (!hier.ok) return hier;

      return { ok: true, resolved: { role: roleRes.role } };
    },
    isDangerous(_args, resolved) {
      const r = resolved.role;
      return {
        dangerous: true,
        summary: `Delete role **${r.name}** (\`${r.id}\`)`,
        details: [
          `This removes the role from ${r.members?.size ?? 0} member(s) and cannot be undone.`,
        ],
      };
    },
    async execute(args, ctx, resolved) {
      const r = resolved.role;
      const snapshot = { id: r.id, name: r.name };
      await r.delete(args.reason || `AI Admin confirmed delete by ${ctx.userId}`);
      return { ok: true, deletedRole: snapshot };
    },
  },

  {
    name: 'manage_member_roles',
    description:
      'Assign or remove a role from one or more server members (e.g., "Give @John the VIP role", "Remove Muted from @Alex").',
    parameters: {
      type: 'OBJECT',
      properties: {
        operation: { type: 'STRING', description: 'One of: add, remove.' },
        role: { type: 'STRING', description: 'Role name, <@&id>, or ID.' },
        member: { type: 'STRING', description: 'Single member name, @mention, or ID.' },
        members: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Multiple member names, @mentions, or IDs.',
        },
        reason: { type: 'STRING', description: 'Audit log reason.' },
      },
      required: ['operation', 'role'],
    },
    async validate(args, ctx) {
      const op = String(args.operation || '').toLowerCase();
      if (op !== 'add' && op !== 'remove') {
        return { ok: false, reason: 'operation must be "add" or "remove".' };
      }

      const permCheck = await checkBotPermissions(ctx.guild, [
        PermissionFlagsBits.ManageRoles,
      ]);
      if (!permCheck.ok) return permCheck;

      const roleRes = await resolveRole(ctx.guild, args.role);
      if (!roleRes.ok) return roleRes;

      const hier = await checkRoleHierarchy(
        ctx.guild,
        roleRes.role,
        op === 'add' ? 'assign' : 'remove'
      );
      if (!hier.ok) return hier;

      const queries = [];
      if (args.member) queries.push(args.member);
      if (Array.isArray(args.members)) queries.push(...args.members);
      if (queries.length === 0) {
        return { ok: false, reason: 'Provide at least one target member.' };
      }

      const targetMembers = [];
      for (const q of queries) {
        const mRes = await resolveMember(ctx.guild, q);
        if (!mRes.ok) return mRes;
        if (!targetMembers.some((m) => m.id === mRes.member.id)) {
          targetMembers.push(mRes.member);
        }
      }

      return {
        ok: true,
        resolved: { op, role: roleRes.role, targetMembers },
      };
    },
    isDangerous(_args, resolved) {
      if (resolved.targetMembers.length >= 5) {
        return {
          dangerous: true,
          summary: `${resolved.op === 'add' ? 'Assign' : 'Remove'} role **${resolved.role.name}** for **${resolved.targetMembers.length}** members`,
          details: resolved.targetMembers
            .slice(0, 10)
            .map((m) => `• ${m.displayName} (\`${m.id}\`)`),
        };
      }
      return false;
    },
    async execute(args, ctx, resolved) {
      const { op, role, targetMembers } = resolved;
      const reason = args.reason || `AI Admin role ${op} by ${ctx.userId}`;
      const updated = [];
      const failed = [];

      for (const member of targetMembers) {
        try {
          if (op === 'add') {
            await member.roles.add(role, reason);
          } else {
            await member.roles.remove(role, reason);
          }
          updated.push({
            id: member.id,
            displayName: member.displayName,
            username: member.user?.username,
          });
        } catch (err) {
          failed.push({ id: member.id, displayName: member.displayName, error: err.message });
        }
      }

      if (updated.length > 0) {
        ctx.remember?.({
          lastReferencedRole: { id: role.id, name: role.name },
          lastReferencedMember: updated[updated.length - 1],
        });
      }

      return {
        ok: updated.length > 0,
        operation: op,
        role: { id: role.id, name: role.name },
        updatedCount: updated.length,
        updated,
        failed,
      };
    },
  },
];
