import { Permission, StaffRole } from './enums';

export const ROLE_PERMISSIONS: Record<StaffRole, readonly Permission[]> = {
  [StaffRole.SUPER_ADMIN]: Object.values(Permission),
  [StaffRole.MANAGER]: [
    Permission.DASHBOARD_VIEW,
    Permission.CATALOG_MANAGE,
    Permission.STOCK_UPLOAD,
    Permission.STOCK_VIEW_SECRET,
    Permission.ORDERS_VIEW,
    Permission.ORDERS_FULFILL_MANUAL,
    Permission.ORDERS_FORCE_REASSIGN,
    Permission.ORDERS_REFUND,
    Permission.USERS_VIEW,
    Permission.USERS_RESTRICT,
    Permission.ORDER_BOTS_MANAGE,
    Permission.FULFILLMENT_GROUPS_MANAGE,
    Permission.SUPPORT_MANAGE,
    Permission.REPORTS_VIEW_EXPORT,
    Permission.ANNOUNCEMENTS_MANAGE,
  ],
  [StaffRole.FINANCE]: [
    Permission.DASHBOARD_VIEW,
    Permission.ORDERS_VIEW,
    Permission.ORDERS_REFUND,
    Permission.WALLET_ADJUST_BALANCE,
    Permission.PAYMENTS_VIEW,
    Permission.PAYMENTS_RECONCILE,
    Permission.REPORTS_VIEW_EXPORT,
  ],
  [StaffRole.OPERATOR]: [
    Permission.DASHBOARD_VIEW,
    Permission.ORDERS_VIEW,
    Permission.ORDERS_FULFILL_MANUAL,
    Permission.ORDERS_REFUND,
  ],
  [StaffRole.SUPPORT]: [
    Permission.DASHBOARD_VIEW,
    Permission.ORDERS_VIEW,
    Permission.USERS_VIEW,
    Permission.USERS_RESTRICT,
    Permission.SUPPORT_MANAGE,
  ],
};

/** Computes deduplicated permissions granted by role plus explicit customPermissions overrides. */
export function getEffectivePermissions(
  role: StaffRole,
  customPermissions?: readonly string[],
): Permission[] {
  const validPermissions = new Set<string>(Object.values(Permission));
  const merged = new Set<Permission>(ROLE_PERMISSIONS[role] ?? []);
  if (customPermissions) {
    for (const perm of customPermissions) {
      if (validPermissions.has(perm)) {
        merged.add(perm as Permission);
      }
    }
  }
  return Array.from(merged);
}

/** Checks whether a staff role plus optional customPermissions grants the required permission. */
export function hasPermission(
  role: StaffRole,
  customPermissions: readonly string[] | undefined,
  required: Permission,
): boolean {
  if (ROLE_PERMISSIONS[role]?.includes(required)) {
    return true;
  }
  return Boolean(customPermissions?.includes(required));
}
