'use client';

import { LogOut, Shield } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Sidebar } from '@/components/layout/sidebar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/lib/auth-context';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { staff, isLoading, logout } = useAuth();
  const [show2FaHint, setShow2FaHint] = useState(false);

  useEffect(() => {
    if (!isLoading && !staff) {
      router.replace('/login');
    }
  }, [isLoading, staff, router]);

  if (isLoading || !staff) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas text-sm text-muted">
        Verifying session...
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-canvas">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-border bg-surface px-6">
          <div className="flex items-center gap-3">
            <span className="text-sm font-medium text-ink">{staff.name}</span>
            <Badge variant="info">{staff.role}</Badge>
            <span className="hidden text-xs text-muted sm:inline">{staff.email}</span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShow2FaHint((prev) => !prev)}
            >
              <Shield className="h-3.5 w-3.5" />
              {staff.isTotpEnabled ? '2FA active' : '2FA off'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                await logout();
                router.replace('/login');
              }}
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out
            </Button>
          </div>
        </header>

        {show2FaHint && (
          <div className="border-b border-border bg-blue-50 px-6 py-2 text-xs text-blue-900">
            Configure two-factor authentication from the Staff page security modal.
          </div>
        )}

        <main className="flex-1 p-6">{children}</main>
      </div>
    </div>
  );
}
