'use client';

import { Permission, TicketStatus, TicketTopic } from '@dsdukan/shared';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import {
  AssignableSupportStaff,
  SupportTicketView,
  TicketDetailDrawer,
  ticketStatusBadgeVariant,
} from '@/components/support/ticket-detail-drawer';
import { AccessDenied } from '@/components/ui/access-denied';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';
import { cn } from '@/lib/cn';

interface SupportTicketsPage {
  items: SupportTicketView[];
  total: number;
  page: number;
  limit: number;
}

function SupportConsoleContent() {
  const { can } = usePermissions();
  const allowed = can(Permission.SUPPORT_MANAGE);
  const searchParams = useSearchParams();
  const deepLinkedTicketId = searchParams.get('ticketId');

  const [status, setStatus] = useState('');
  const [topic, setTopic] = useState('');
  const [search, setSearch] = useState('');
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(deepLinkedTicketId);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (deepLinkedTicketId) {
      setSelectedTicketId(deepLinkedTicketId);
    }
  }, [deepLinkedTicketId]);

  const params = new URLSearchParams({ page: '1', limit: '30' });
  if (status) params.set('status', status);
  if (topic) params.set('topic', topic);
  if (search.trim()) params.set('search', search.trim());

  const ticketsQuery = useQuery({
    queryKey: ['support-tickets', status, topic, search],
    enabled: allowed,
    queryFn: () => apiFetch<SupportTicketsPage>(`/support/tickets?${params.toString()}`),
  });

  const staffQuery = useQuery({
    queryKey: ['support-assignable-staff'],
    enabled: allowed,
    queryFn: () => apiFetch<AssignableSupportStaff[]>('/support/tickets/assignable-staff'),
  });

  if (!allowed) {
    return <AccessDenied requiredPermission={Permission.SUPPORT_MANAGE} />;
  }

  const staffNameMap = new Map(
    (staffQuery.data ?? []).map((member) => [member.id, member.name]),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Customer support</h1>
          <p className="mt-1 text-sm text-muted">
            Review multi-turn customer threads, inspect Telegram attachments, assign agents, and
            send replies directly to customers.
          </p>
        </div>
        <span className="rounded-xl border border-border bg-surface px-3 py-2 text-xs text-muted">
          Total tickets:{' '}
          <span className="font-mono font-semibold text-ink">{ticketsQuery.data?.total ?? 0}</span>
        </span>
      </div>

      {notice && (
        <div
          role="status"
          className={cn(
            'rounded-xl border px-4 py-3 text-xs',
            notice.kind === 'error'
              ? 'border-rose-500/30 bg-rose-950/40 text-rose-300'
              : 'border-emerald-500/30 bg-emerald-950/30 text-emerald-300',
          )}
        >
          {notice.text}
        </div>
      )}

      <Card className="grid gap-3 p-4 md:grid-cols-3">
        <Input
          aria-label="Search tickets"
          placeholder="Ticket code, @username, or Telegram ID"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <Select
          aria-label="Filter status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">All statuses</option>
          {Object.values(TicketStatus).map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </Select>
        <Select aria-label="Filter topic" value={topic} onChange={(e) => setTopic(e.target.value)}>
          <option value="">All topics</option>
          {Object.values(TicketTopic).map((tp) => (
            <option key={tp} value={tp}>
              {tp.replaceAll('_', ' ')}
            </option>
          ))}
        </Select>
      </Card>

      <Card className="divide-y divide-border">
        {ticketsQuery.isLoading ? (
          <p className="p-5 text-sm text-muted">Loading support tickets...</p>
        ) : ticketsQuery.isError ? (
          <p className="p-5 text-sm text-rose-400">Failed to load support tickets.</p>
        ) : (ticketsQuery.data?.items ?? []).length === 0 ? (
          <p className="p-5 text-sm text-muted">No tickets match these filters.</p>
        ) : (
          (ticketsQuery.data?.items ?? []).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSelectedTicketId(item.id)}
              className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[#0B1120]"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-ink">
                    {item.ticketCode}
                  </span>
                  <Badge variant="default">{item.topic.replaceAll('_', ' ')}</Badge>
                  {item.assignedStaffId && (
                    <span className="text-[11px] text-emerald-300">
                      Assigned: {staffNameMap.get(item.assignedStaffId) ?? item.assignedStaffId}
                    </span>
                  )}
                </div>
                <p className="text-xs text-muted">
                  TG {item.customerTelegramId ?? 'unknown'} · {item.messages.length} message(s)
                  {item.relatedOrderId ? ` · Order linked` : ''}
                  {item.relatedDepositId ? ` · Deposit linked` : ''}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <Badge variant={ticketStatusBadgeVariant(item.status)}>{item.status}</Badge>
                <span className="font-mono text-xs text-muted">
                  {new Date(item.updatedAt).toLocaleString()}
                </span>
              </div>
            </button>
          ))
        )}
      </Card>

      <TicketDetailDrawer
        ticketId={selectedTicketId}
        onClose={() => setSelectedTicketId(null)}
        staffOptions={staffQuery.data ?? []}
        onNotice={setNotice}
      />
    </div>
  );
}

export default function SupportPage() {
  return (
    <Suspense fallback={<div className="p-5 text-sm text-muted">Loading support console...</div>}>
      <SupportConsoleContent />
    </Suspense>
  );
}
