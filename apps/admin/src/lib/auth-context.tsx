'use client';

import { hasPermission, Permission, StaffRole } from '@dsdukan/shared';
import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch } from './api-client';

export interface StaffSession {
  id: string;
  email: string;
  name: string;
  role: StaffRole;
  telegramUserId: string | null;
  operatorAutoRefundCap: string | null;
  customPermissions: string[];
  permissions: Permission[];
  isTotpEnabled: boolean;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuthContextValue {
  staff: StaffSession | null;
  isLoading: boolean;
  refreshMe: () => Promise<void>;
  setStaffSession: (staff: StaffSession | null) => void;
  logout: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [staff, setStaff] = useState<StaffSession | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  const refreshMe = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await apiFetch<{ staff: StaffSession }>('/auth/me');
      setStaff(data.staff);
    } catch {
      setStaff(null);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  const logout = useCallback(async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } finally {
      setStaff(null);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        staff,
        isLoading,
        refreshMe,
        setStaffSession: setStaff,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

export function usePermissions() {
  const { staff } = useAuth();

  const can = useCallback(
    (permission: Permission): boolean => {
      if (!staff) return false;
      if (staff.permissions?.includes(permission)) return true;
      return hasPermission(staff.role, staff.customPermissions, permission);
    },
    [staff],
  );

  const canAny = useCallback(
    (permissions: Permission[]): boolean => permissions.some((p) => can(p)),
    [can],
  );

  return { can, canAny, role: staff?.role ?? null };
}
