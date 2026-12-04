'use client';

import { Permission } from '@dsdukan/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Activity, FolderTree, Settings, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';

interface HealthStatus {
  status: string;
  mongoReplicaSet: string;
  redis: string;
}

export default function OverviewPage() {
  const { can } = usePermissions();
  const healthQuery = useQuery({
    queryKey: ['health'],
    queryFn: () => apiFetch<HealthStatus>('/health'),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-ink">Operations overview</h1>
        <p className="mt-1 text-sm text-muted">
          Phase 1 control plane status and quick administrative surfaces.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm">Core API & Replica Set</CardTitle>
            <Activity className="h-4 w-4 text-muted" />
          </CardHeader>
          <CardContent>
            {healthQuery.isLoading ? (
              <p className="text-xs text-muted">Checking health...</p>
            ) : healthQuery.isError ? (
              <Badge variant="danger">API unreachable</Badge>
            ) : (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <Badge variant="success">Healthy</Badge>
                  <span className="font-mono text-xs text-muted">
                    RS: {healthQuery.data?.mongoReplicaSet}
                  </span>
                </div>
                <p className="text-xs text-muted">Redis: {healthQuery.data?.redis}</p>
              </div>
            )}
          </CardContent>
        </Card>

        {can(Permission.CATALOG_MANAGE) && (
          <Link href="/catalog">
            <Card className="h-full transition-colors hover:border-cobalt">
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-sm">Product Catalog</CardTitle>
                <FolderTree className="h-4 w-4 text-muted" />
              </CardHeader>
              <CardContent>
                <p className="text-xs text-muted">
                  Manage categories, custom emojis, dynamic input schemas, and USDT packages.
                </p>
              </CardContent>
            </Card>
          </Link>
        )}

        {can(Permission.STAFF_MANAGE) && (
          <Link href="/staff">
            <Card className="h-full transition-colors hover:border-cobalt">
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-sm">Staff & Permissions</CardTitle>
                <Users className="h-4 w-4 text-muted" />
              </CardHeader>
              <CardContent>
                <p className="text-xs text-muted">
                  Provision staff roles, Telegram group IDs, refund ceilings, and 2FA resets.
                </p>
              </CardContent>
            </Card>
          </Link>
        )}

        {can(Permission.SETTINGS_MANAGE) && (
          <Link href="/settings">
            <Card className="h-full transition-colors hover:border-cobalt">
              <CardHeader className="flex flex-row items-center justify-between space-y-0">
                <CardTitle className="text-sm">System Settings</CardTitle>
                <Settings className="h-4 w-4 text-muted" />
              </CardHeader>
              <CardContent>
                <p className="text-xs text-muted">
                  Configure maintenance mode, USDT min deposit, payment IDs, and SLA timers.
                </p>
              </CardContent>
            </Card>
          </Link>
        )}
      </div>
    </div>
  );
}
