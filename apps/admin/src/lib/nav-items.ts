import { Permission } from '@dsdukan/shared';
import {
  FileText,
  FolderTree,
  LayoutDashboard,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  label: string;
  href: string;
  permission: Permission;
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
    label: 'Catalog',
    href: '/catalog',
    permission: Permission.CATALOG_MANAGE,
    icon: FolderTree,
  },
  {
    label: 'Staff',
    href: '/staff',
    permission: Permission.STAFF_MANAGE,
    icon: Users,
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
