'use client';

import { TicketStatus, TicketTopic } from '@dsdukan/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, Send, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api-client';

export interface SupportTicketAttachmentView {
  telegramFileId: string;
  fileName: string;
  mimeType: string;
  mediaType?: 'PHOTO' | 'DOCUMENT';
}

export interface SupportTicketMessageView {
  senderType: string;
  senderId: string;
  text: string;
  at: string;
  attachments: SupportTicketAttachmentView[];
}

export interface SupportTicketView {
  id: string;
  ticketCode: string;
  topic: TicketTopic;
  status: TicketStatus;
  customerTelegramId: string | null;
  assignedStaffId: string | null;
  relatedOrderId: string | null;
  relatedDepositId: string | null;
  messages: SupportTicketMessageView[];
  createdAt: string;
  updatedAt: string;
}

export interface AssignableSupportStaff {
  id: string;
  name: string;
  role: string;
}

export function ticketStatusBadgeVariant(
  status: TicketStatus,
): 'success' | 'warning' | 'info' | 'default' {
  switch (status) {
    case TicketStatus.OPEN:
      return 'warning';
    case TicketStatus.IN_PROGRESS:
      return 'info';
    case TicketStatus.RESOLVED:
      return 'success';
    default:
      return 'default';
  }
}

function isPhotoAttachment(file: SupportTicketAttachmentView): boolean {
  if (file.mediaType === 'PHOTO') return true;
  if (file.mediaType === 'DOCUMENT') return false;
  return /^image\//i.test(file.mimeType);
}

interface TicketDetailDrawerProps {
  ticketId: string | null;
  onClose: () => void;
  staffOptions: AssignableSupportStaff[];
  onNotice: (notice: { kind: 'ok' | 'error'; text: string }) => void;
}

export function TicketDetailDrawer({
  ticketId,
  onClose,
  staffOptions,
  onNotice,
}: TicketDetailDrawerProps) {
  const queryClient = useQueryClient();
  const [reply, setReply] = useState('');

  useEffect(() => {
    setReply('');
  }, [ticketId]);

  useEffect(() => {
    if (!ticketId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ticketId, onClose]);

  const detailQuery = useQuery({
    queryKey: ['support-ticket', ticketId],
    enabled: Boolean(ticketId),
    queryFn: () => apiFetch<SupportTicketView>(`/support/tickets/${ticketId}`),
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['support-tickets'] });
    if (ticketId) {
      void queryClient.invalidateQueries({ queryKey: ['support-ticket', ticketId] });
    }
  };

  const updateMutation = useMutation({
    mutationFn: (body: { status?: TicketStatus; assignedStaffId?: string | null }) =>
      apiFetch<SupportTicketView>(`/support/tickets/${ticketId}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['support-ticket', ticketId], updated);
      onNotice({ kind: 'ok', text: `Ticket ${updated.ticketCode} updated.` });
      refresh();
    },
    onError: (err) =>
      onNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Could not update this ticket.',
      }),
  });

  const replyMutation = useMutation({
    mutationFn: () =>
      apiFetch<SupportTicketView>(`/support/tickets/${ticketId}/reply`, {
        method: 'POST',
        body: JSON.stringify({ text: reply.trim(), attachments: [] }),
      }),
    onSuccess: (updated) => {
      setReply('');
      queryClient.setQueryData(['support-ticket', ticketId], updated);
      onNotice({ kind: 'ok', text: `Reply sent to customer for ${updated.ticketCode}.` });
      refresh();
    },
    onError: (err) =>
      onNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Reply could not be sent.',
      }),
  });

  if (!ticketId) return null;

  const ticket = detailQuery.data;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Support ticket details"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-2xl flex-col border-l border-border bg-surface shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-mono text-sm font-semibold text-ink">
                {ticket?.ticketCode ?? 'Loading ticket...'}
              </h2>
              {ticket && (
                <Badge variant={ticketStatusBadgeVariant(ticket.status)}>{ticket.status}</Badge>
              )}
            </div>
            {ticket && (
              <p className="mt-1 text-xs text-muted">
                {ticket.topic.replaceAll('_', ' ')} · Customer TG{' '}
                {ticket.customerTelegramId ?? 'unknown'}
                {ticket.relatedOrderId ? ` · Order ${ticket.relatedOrderId}` : ''}
                {ticket.relatedDepositId ? ` · Deposit ${ticket.relatedDepositId}` : ''}
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="Close ticket drawer"
            onClick={onClose}
            className="rounded-lg p-1 text-muted transition-colors hover:bg-slate-800 hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {detailQuery.isLoading ? (
          <div className="p-5 text-xs text-muted">Loading conversation thread...</div>
        ) : detailQuery.isError || !ticket ? (
          <div className="p-5 text-xs text-rose-300">Unable to load this support ticket.</div>
        ) : (
          <>
            <div className="grid gap-3 border-b border-border bg-[#0B1120] p-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="ticket-status-select"
                  className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-muted"
                >
                  Status
                </label>
                <Select
                  id="ticket-status-select"
                  aria-label="Update ticket status"
                  value={ticket.status}
                  disabled={updateMutation.isPending}
                  onChange={(e) =>
                    updateMutation.mutate({ status: e.target.value as TicketStatus })
                  }
                >
                  {Object.values(TicketStatus).map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <label
                  htmlFor="ticket-assignee-select"
                  className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-muted"
                >
                  Assigned staff
                </label>
                <Select
                  id="ticket-assignee-select"
                  aria-label="Assign staff member"
                  value={ticket.assignedStaffId ?? ''}
                  disabled={updateMutation.isPending}
                  onChange={(e) =>
                    updateMutation.mutate({
                      assignedStaffId: e.target.value ? e.target.value : null,
                    })
                  }
                >
                  <option value="">Unassigned</option>
                  {staffOptions.map((member) => (
                    <option key={member.id} value={member.id}>
                      {member.name} ({member.role})
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {ticket.messages.map((message, idx) => {
                const isStaff = message.senderType === 'STAFF';
                return (
                  <article
                    key={`${message.at}-${idx}`}
                    className={`rounded-xl border border-border p-3.5 ${
                      isStaff ? 'bg-emerald-950/20' : 'bg-[#0B1120]'
                    }`}
                  >
                    <div className="mb-2 flex items-center justify-between text-[11px] text-muted">
                      <span className="font-semibold text-ink">
                        {isStaff ? 'Staff' : 'Customer'}
                      </span>
                      <time>{new Date(message.at).toLocaleString()}</time>
                    </div>
                    <p className="whitespace-pre-wrap text-sm text-ink">
                      {message.text || '(attachment)'}
                    </p>
                    {message.attachments.length > 0 && (
                      <div className="mt-3 space-y-2">
                        {message.attachments.map((file) => {
                          const src = `/api/v1/support/tickets/${ticket.id}/attachments/${encodeURIComponent(file.telegramFileId)}`;
                          if (isPhotoAttachment(file)) {
                            return (
                              <div
                                key={file.telegramFileId}
                                className="overflow-hidden rounded-lg border border-border bg-surface p-2"
                              >
                                <img
                                  src={src}
                                  alt={file.fileName || 'Support attachment'}
                                  className="max-h-72 w-auto rounded object-contain"
                                />
                                <a
                                  href={src}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="mt-1.5 inline-block text-xs text-emerald-400 hover:underline"
                                >
                                  Open full image ({file.fileName || 'photo'})
                                </a>
                              </div>
                            );
                          }
                          return (
                            <a
                              key={file.telegramFileId}
                              href={src}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-xs text-emerald-400 hover:border-emerald-500/40 hover:underline"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              {file.fileName || 'Download attachment'}
                            </a>
                          );
                        })}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>

            {ticket.status !== TicketStatus.CLOSED && (
              <form
                className="space-y-3 border-t border-border bg-[#0B1120] p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!reply.trim()) return;
                  replyMutation.mutate();
                }}
              >
                <Textarea
                  aria-label="Reply to customer"
                  placeholder="Write a reply to send to the customer in Telegram..."
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  required
                  maxLength={2000}
                />
                <div className="flex justify-end">
                  <Button type="submit" disabled={replyMutation.isPending || !reply.trim()}>
                    <Send className="h-3.5 w-3.5" />
                    {replyMutation.isPending ? 'Sending...' : 'Send reply'}
                  </Button>
                </div>
              </form>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
