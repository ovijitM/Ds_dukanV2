import { describe, expect, it } from 'vitest';
import { Permission, StaffRole } from '../src/enums';
import { ROLE_PERMISSIONS, hasPermission } from '../src/rbac';

describe('RBAC permission matrix', () => {
  it('grants SUPER_ADMIN all permissions including settings:manage and staff:manage', () => {
    for (const perm of Object.values(Permission)) {
      expect(hasPermission(StaffRole.SUPER_ADMIN, [], perm)).toBe(true);
    }
    expect(ROLE_PERMISSIONS[StaffRole.SUPER_ADMIN]).toContain(Permission.SETTINGS_MANAGE);
  });

  it('enforces exact boundaries for MANAGER, FINANCE, OPERATOR, and SUPPORT', () => {
    expect(hasPermission(StaffRole.MANAGER, [], Permission.CATALOG_MANAGE)).toBe(true);
    expect(hasPermission(StaffRole.MANAGER, [], Permission.ORDER_BOTS_MANAGE)).toBe(true);
    expect(hasPermission(StaffRole.MANAGER, [], Permission.REPORTS_VIEW_EXPORT)).toBe(true);
    expect(hasPermission(StaffRole.MANAGER, [], Permission.AUDIT_VIEW)).toBe(false);
    expect(hasPermission(StaffRole.MANAGER, [], Permission.SETTINGS_MANAGE)).toBe(false);
    expect(hasPermission(StaffRole.MANAGER, [], Permission.WALLET_ADJUST_BALANCE)).toBe(false);

    expect(hasPermission(StaffRole.FINANCE, [], Permission.WALLET_ADJUST_BALANCE)).toBe(true);
    expect(hasPermission(StaffRole.FINANCE, [], Permission.PAYMENTS_RECONCILE)).toBe(true);
    expect(hasPermission(StaffRole.FINANCE, [], Permission.CATALOG_MANAGE)).toBe(false);

    expect(hasPermission(StaffRole.OPERATOR, [], Permission.ORDERS_FULFILL_MANUAL)).toBe(true);
    expect(hasPermission(StaffRole.OPERATOR, [], Permission.ORDERS_REFUND)).toBe(true);
    expect(hasPermission(StaffRole.OPERATOR, [], Permission.STOCK_UPLOAD)).toBe(false);

    expect(hasPermission(StaffRole.SUPPORT, [], Permission.SUPPORT_MANAGE)).toBe(true);
    expect(hasPermission(StaffRole.SUPPORT, [], Permission.USERS_RESTRICT)).toBe(true);
    expect(hasPermission(StaffRole.SUPPORT, [], Permission.ORDERS_REFUND)).toBe(false);

    expect(hasPermission(StaffRole.SUPPORT, [Permission.AUDIT_VIEW], Permission.AUDIT_VIEW)).toBe(
      true,
    );
  });
});
