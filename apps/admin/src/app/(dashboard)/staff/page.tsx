'use client';

import { Permission } from '@dsdukan/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ColumnDef,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table';
import { Eye, Plus, RotateCcw, UserCog } from 'lucide-react';
import { useMemo, useState } from 'react';
import { StaffDetailDrawer } from '@/components/staff/staff-detail-drawer';
import { StaffDialog, StaffRow } from '@/components/staff/staff-dialog';
import { AccessDenied } from '@/components/ui/access-denied';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';

export default function StaffPage() {
  const { can } = usePermissions();
  const allowed = can(Permission.STAFF_MANAGE);
  const queryClient = useQueryClient();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<StaffRow | null>(null);
  const [detailStaffId, setDetailStaffId] = useState<string | null>(null);

  const staffQuery = useQuery({
    queryKey: ['staff'],
    enabled: allowed,
    queryFn: () => apiFetch<{ items: StaffRow[] }>('/staff'),
  });

  const resetTotpMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/staff/${id}/reset-totp`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['staff'] });
    },
  });

  const columns = useMemo<ColumnDef<StaffRow>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Name',
        cell: ({ row }) => (
          <div>
            <p className="font-medium text-ink">{row.original.name}</p>
            <p className="text-xs text-muted">{row.original.email}</p>
          </div>
        ),
      },
      {
        accessorKey: 'role',
        header: 'Role',
        cell: ({ row }) => <Badge variant="info">{row.original.role}</Badge>,
      },
      {
        accessorKey: 'telegramUserId',
        header: 'Telegram ID',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-muted">
            {row.original.telegramUserId ?? '—'}
          </span>
        ),
      },
      {
        accessorKey: 'operatorAutoRefundCap',
        header: 'Refund Cap',
        cell: ({ row }) => (
          <span className="font-mono text-xs tabular-nums">
            {row.original.operatorAutoRefundCap ? `${row.original.operatorAutoRefundCap} USDT` : '—'}
          </span>
        ),
      },
      {
        accessorKey: 'isTotpEnabled',
        header: '2FA',
        cell: ({ row }) => (
          <Badge variant={row.original.isTotpEnabled ? 'success' : 'default'}>
            {row.original.isTotpEnabled ? 'Enabled' : 'Off'}
          </Badge>
        ),
      },
      {
        accessorKey: 'isActive',
        header: 'Status',
        cell: ({ row }) => (
          <Badge variant={row.original.isActive ? 'success' : 'danger'}>
            {row.original.isActive ? 'Active' : 'Disabled'}
          </Badge>
        ),
      },
      {
        id: 'actions',
        header: 'Actions',
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDetailStaffId(row.original.id)}
            >
              <Eye className="h-3.5 w-3.5" />
              Details
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setEditing(row.original);
                setDialogOpen(true);
              }}
            >
              <UserCog className="h-3.5 w-3.5" />
              Edit
            </Button>
            {row.original.isTotpEnabled && (
              <Button
                variant="outline"
                size="sm"
                disabled={resetTotpMutation.isPending}
                onClick={() => resetTotpMutation.mutate(row.original.id)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset 2FA
              </Button>
            )}
          </div>
        ),
      },
    ],
    [resetTotpMutation],
  );

  const table = useReactTable({
    data: staffQuery.data?.items ?? [],
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  if (!allowed) {
    return <AccessDenied requiredPermission={Permission.STAFF_MANAGE} />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Staff & permissions</h1>
          <p className="mt-1 text-sm text-muted">
            Manage dashboard roles, Telegram operator IDs, and refund ceilings.
          </p>
        </div>

        <Button
          onClick={() => {
            setEditing(null);
            setDialogOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          Create staff
        </Button>
      </div>

      <Card>
        {staffQuery.isLoading ? (
          <div className="p-6 text-sm text-muted">Loading staff directory...</div>
        ) : (
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((hg) => (
                <TableRow key={hg.id}>
                  {hg.headers.map((header) => (
                    <TableHead key={header.id}>
                      {flexRender(header.column.columnDef.header, header.getContext())}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.map((row) => (
                <TableRow key={row.id}>
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      <StaffDetailDrawer
        staffId={detailStaffId}
        escapeDisabled={dialogOpen}
        onClose={() => setDetailStaffId(null)}
        onOpenEdit={(staffRow) => {
          setEditing(staffRow);
          setDialogOpen(true);
        }}
      />

      <StaffDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        editing={editing}
        onSaved={() => {
          void queryClient.invalidateQueries({ queryKey: ['staff'] });
          if (detailStaffId) {
            void queryClient.invalidateQueries({ queryKey: ['staff-detail', detailStaffId] });
          }
        }}
      />
    </div>
  );
}
