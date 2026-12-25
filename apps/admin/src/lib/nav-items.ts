import { Permission } from '@dsdukan/shared';
import {
  BarChart3,
  CreditCard,
  FileText,
  FolderTree,
  GitBranch,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  Megaphone,
  Workflow,
  Settings,
  ShoppingBag,
  Trophy,
  UserCheck,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  label: string;
  href: string;
  permission?: Permission;
  anyPermissions?: Permission[];
  icon: LucideIcon;
}

export const NAV_ITEMS: NavItem[] = [
  {
    label: 'Overview',
    href: '/overview',
    permission: Permission.DASHBOARD_VIEW,
    icon: LayoutDashboard,
  },
  {
    label: 'Orders',
    href: '/orders',
    permission: Permission.ORDERS_VIEW,
    icon: ShoppingBag,
  },
  {
    label: 'Order Bots & Routing',
    href: '/fulfillment-groups',
    anyPermissions: [Permission.ORDER_BOTS_MANAGE, Permission.FULFILLMENT_GROUPS_MANAGE],
    icon: Workflow,
  },
  {
    label: 'Support',
    href: '/support',
    permission: Permission.SUPPORT_MANAGE,
    icon: LifeBuoy,
  },
  {
    label: 'Announcements',
    href: '/announcements',
    permission: Permission.ANNOUNCEMENTS_MANAGE,
    icon: Megaphone,
  },
  {
    label: 'Payments',
    href: '/payments',
    permission: Permission.PAYMENTS_VIEW,
    icon: CreditCard,
  },
  {
    label: 'Payment Settings',
    href: '/payment-settings',
    permission: Permission.SETTINGS_MANAGE,
    icon: Wallet,
  },
  {
    label: 'Catalog',
    href: '/catalog',
    permission: Permission.CATALOG_MANAGE,
    icon: FolderTree,
  },
  {
    label: 'Stock Vault',
    href: '/stock',
    permission: Permission.STOCK_UPLOAD,
    icon: KeyRound,
  },
  {
    label: 'Leaderboard',
    href: '/leaderboard',
    anyPermissions: [Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE],
    icon: Trophy,
  },
  {
    label: 'Referrals',
    href: '/referrals',
    permission: Permission.USERS_VIEW,
    icon: GitBranch,
  },
  {
    label: 'Users',
    href: '/users',
    anyPermissions: [Permission.USERS_VIEW, Permission.WALLET_ADJUST_BALANCE],
    icon: UserCheck,
  },
  {
    label: 'Staff',
    href: '/staff',
    permission: Permission.STAFF_MANAGE,
    icon: Users,
  },
  {
    label: 'Reports',
    href: '/reports',
    permission: Permission.REPORTS_VIEW_EXPORT,
    icon: BarChart3,
  },
  {
    label: 'Audit Logs',
    href: '/audit-logs',
    permission: Permission.AUDIT_VIEW,
    icon: FileText,
  },
  {
    label: 'System Settings',
    href: '/settings',
    permission: Permission.SETTINGS_MANAGE,
    icon: Settings,
  },
];
