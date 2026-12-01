// Role moderation: listing, create/edit/delete, assign/remove (single + bulk), and reordering.

import { ensureAllMembers, resolveMember, resolveRole, resolvePermissionNames } from './resolvers.js';

export function listRoles(ctx) {
  const roles = ctx.guild.roles.cache
    .filter((r) => r.id !== ctx.guild.id)
    .sort((a, b) => b.position - a.position)
    .map((r) => ({ id: r.id, name: r.name, position: r.position, memberCount: r.members.size }));
  return { success: true, roles };
}

export async function createRole(ctx, args) {
  const { bits, unknown } = resolvePermissionNames(args.permissions);
  try {
    const role = await ctx.guild.roles.create({
      name: args.name ?? 'new role',
      color: args.color ?? undefined,
      hoist: args.hoist ?? false,
      mentionable: args.mentionable ?? false,
      permissions: bits,
      reason: ctx.reason,
    });
    return { success: true, action: 'create_role', role: role.name, roleId: role.id, ignoredPermissions: unknown };
  } catch (err) {
    return { error: `couldn't create role: ${err.message}` };
  }
}

export async function editRole(ctx, args) {
  const role = resolveRole(ctx.guild, args);
  if (!role) return { error: 'role not found' };
  const patch = {};
  if (args.name !== undefined) patch.name = args.name;
  if (args.color !== undefined) patch.color = args.color;
  if (args.hoist !== undefined) patch.hoist = args.hoist;
  if (args.mentionable !== undefined) patch.mentionable = args.mentionable;
  let unknown = [];
  if (args.permissions !== undefined) {
    const r = resolvePermissionNames(args.permissions);
    patch.permissions = r.bits;
    unknown = r.unknown;
  }
  try {
    await role.edit({ ...patch, reason: ctx.reason });
    return { success: true, action: 'edit_role', role: role.name, roleId: role.id, ignoredPermissions: unknown };
  } catch (err) {
    return { error: `couldn't edit role ${role.name}: ${err.message}` };
  }
}

export async function deleteRole(ctx, args) {
  const role = resolveRole(ctx.guild, args);
  if (!role) return { error: 'role not found' };
  if (role.id === ctx.guild.id) return { error: 'cannot delete @everyone' };
  const name = role.name;
  try {
    await role.delete(ctx.reason);
    return { success: true, action: 'delete_role', role: name };
  } catch (err) {
    return { error: `couldn't delete role ${name}: ${err.message}` };
  }
}

export async function assignRole(ctx, args) {
  const role = resolveRole(ctx.guild, args);
  if (!role) return { error: 'role not found' };
  const t = await resolveMember(ctx.guild, args);
  if (!t) return { error: 'could not find that user' };
  try {
    await t.roles.add(role, ctx.reason);
    return { success: true, action: 'assign_role', role: role.name, user: t.user.username };
  } catch (err) {
    return { error: `couldn't assign ${role.name} to ${t.user.username}: ${err.message}` };
  }
}

export async function removeRole(ctx, args) {
  const role = resolveRole(ctx.guild, args);
  if (!role) return { error: 'role not found' };
  const t = await resolveMember(ctx.guild, args);
  if (!t) return { error: 'could not find that user' };
  try {
    await t.roles.remove(role, ctx.reason);
    return { success: true, action: 'remove_role', role: role.name, user: t.user.username };
  } catch (err) {
    return { error: `couldn't remove ${role.name} from ${t.user.username}: ${err.message}` };
  }
}

export async function setRolePosition(ctx, args) {
  const role = resolveRole(ctx.guild, args);
  if (!role) return { error: 'role not found' };
  if (role.id === ctx.guild.id) return { error: 'cannot move @everyone' };
  try {
    await role.setPosition(Number(args.position) || 0);
    return { success: true, action: 'set_role_position', role: role.name, position: role.position };
  } catch (err) {
    return { error: `couldn't move role ${role.name}: ${err.message}` };
  }
}

// Count who a bulk role op WOULD touch (for the confirmation summary), without mutating anything.
export async function bulkRoleTargets(ctx, { roleId, roleName, includeBots = false, mode = 'add' }) {
  const role = resolveRole(ctx.guild, { roleId, roleName });
  if (!role) return { error: 'role not found' };
  const coll = await ensureAllMembers(ctx.guild);
  const targets = coll.filter((m) => {
    if (!includeBots && m.user.bot) return false;
    return mode === 'add' ? !m.roles.cache.has(role.id) : m.roles.cache.has(role.id);
  });
  return { role, count: targets.size, members: targets };
}

export async function applyBulkRole(ctx, { role, members, mode = 'add' }) {
  let ok = 0;
  let failed = 0;
  for (const m of members.values()) {
    try {
      if (mode === 'add') await m.roles.add(role, ctx.reason);
      else await m.roles.remove(role, ctx.reason);
      ok++;
    } catch {
      failed++;
    }
  }
  return { success: true, action: mode === 'add' ? 'assign_role_bulk' : 'remove_role_bulk', role: role.name, affected: ok, failed };
}
