'use client';

import { TicketStatus, TicketTopic, Permission } from '@dsdukan/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AccessDenied } from '@/components/ui/access-denied';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';

interface Ticket { id: string; ticketCode: string; topic: TicketTopic; status: TicketStatus; customerTelegramId: string | null; assignedStaffId: string | null; relatedOrderId: string | null; relatedDepositId: string | null; messages: Array<{senderType: string; senderId: string; text: string; at: string; attachments: Array<{telegramFileId: string; fileName: string; mimeType: string}>}>; createdAt: string; updatedAt: string; }
interface Page { items: Ticket[]; total: number; page: number; limit: number; }

export default function SupportPage() {
  const { can } = usePermissions();
  const allowed = can(Permission.SUPPORT_MANAGE);
  const client = useQueryClient();
  const [status, setStatus] = useState('');
  const [topic, setTopic] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [notice, setNotice] = useState('');
  const params = new URLSearchParams({page:'1', limit:'30'});
  if (status) params.set('status', status);
  if (topic) params.set('topic', topic);
  if (search.trim()) params.set('search', search.trim());
  const tickets = useQuery({queryKey:['support-tickets',status,topic,search],enabled:allowed,queryFn:()=>apiFetch<Page>(`/support/tickets?${params}`)});
  const detail = useQuery({queryKey:['support-ticket',selected],enabled:Boolean(allowed&&selected),queryFn:()=>apiFetch<Ticket>(`/support/tickets/${selected}`)});
  const refresh = () => {void client.invalidateQueries({queryKey:['support-tickets']}); void client.invalidateQueries({queryKey:['support-ticket',selected]});};
  const update = useMutation({mutationFn:(body:object)=>apiFetch<Ticket>(`/support/tickets/${selected}`,{method:'PATCH',body:JSON.stringify(body)}),onSuccess:()=>{setNotice('Ticket updated.');refresh();},onError:()=>setNotice('Could not update this ticket.')});
  const sendReply = useMutation({mutationFn:()=>apiFetch<Ticket>(`/support/tickets/${selected}/reply`,{method:'POST',body:JSON.stringify({text:reply})}),onSuccess:()=>{setReply('');setNotice('Reply sent to the customer.');refresh();},onError:()=>setNotice('Reply could not be sent.')});
  if (!allowed) return <AccessDenied requiredPermission={Permission.SUPPORT_MANAGE} />;
  const ticket = detail.data;
  return <div className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-xl font-semibold text-ink">Customer support</h1><p className="mt-1 text-sm text-muted">Review ticket threads, reply to customers, and update ownership and status.</p></div><span className="rounded-xl border border-border bg-surface px-3 py-2 text-xs text-muted">{tickets.data?.total ?? 0} tickets</span></div>
    {notice && <p role="status" className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted">{notice}</p>}
    <Card className="grid gap-3 p-4 md:grid-cols-3"><Input aria-label="Search tickets" placeholder="Ticket code or Telegram ID" value={search} onChange={(e)=>setSearch(e.target.value)} /><Select aria-label="Filter status" value={status} onChange={(e)=>setStatus(e.target.value)}><option value="">All statuses</option>{Object.values(TicketStatus).map(x=><option key={x} value={x}>{x}</option>)}</Select><Select aria-label="Filter topic" value={topic} onChange={(e)=>setTopic(e.target.value)}><option value="">All topics</option>{Object.values(TicketTopic).map(x=><option key={x} value={x}>{x.replaceAll('_',' ')}</option>)}</Select></Card>
    <Card className="divide-y divide-border">{tickets.isLoading ? <p className="p-5 text-sm text-muted">Loading tickets…</p> : (tickets.data?.items ?? []).map((item)=><button key={item.id} type="button" onClick={()=>setSelected(item.id)} className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-rail/70"><span><span className="font-mono text-xs font-semibold text-ink">{item.ticketCode}</span><span className="ml-3 text-xs text-muted">{item.topic.replaceAll('_',' ')} · TG {item.customerTelegramId ?? 'unknown'} · {item.messages.length} messages</span></span><span className="flex items-center gap-3"><Badge variant={item.status === TicketStatus.CLOSED ? 'default' : item.status === TicketStatus.IN_PROGRESS ? 'info' : 'warning'}>{item.status}</Badge><span className="text-xs text-muted">{new Date(item.updatedAt).toLocaleString()}</span></span></button>)}{!tickets.isLoading && !tickets.data?.items.length && <p className="p-5 text-sm text-muted">No tickets match these filters.</p>}</Card>
    {selected && <div className="fixed inset-0 z-40 flex justify-end bg-slate-950/75" onClick={()=>setSelected(null)}><aside role="dialog" aria-modal="true" aria-label="Support ticket details" onClick={(e)=>e.stopPropagation()} className="flex h-full w-full max-w-2xl flex-col border-l border-border bg-surface shadow-2xl"><div className="flex items-start justify-between border-b border-border p-5"><div><h2 className="font-mono text-sm font-semibold text-ink">{ticket?.ticketCode ?? 'Loading ticket…'}</h2><p className="mt-1 text-xs text-muted">{ticket?.topic.replaceAll('_',' ')} {ticket?.relatedOrderId ? `· Order ${ticket.relatedOrderId}` : ''}</p></div><Button variant="ghost" onClick={()=>setSelected(null)}>Close</Button></div>
      {ticket && <><div className="flex flex-wrap gap-2 border-b border-border p-4"><Select aria-label="Update ticket status" className="w-auto" value={ticket.status} onChange={(e)=>update.mutate({status:e.target.value})}>{Object.values(TicketStatus).map(x=><option key={x} value={x}>{x}</option>)}</Select><Button variant="outline" size="sm" onClick={()=>update.mutate({assignedStaffId:null})}>Unassign</Button></div><div className="flex-1 space-y-3 overflow-y-auto p-4">{ticket.messages.map((message,i)=><article key={`${message.at}-${i}`} className={`rounded-xl border border-border p-3 ${message.senderType === 'STAFF' ? 'bg-emerald-950/20' : 'bg-rail/60'}`}><div className="mb-2 flex justify-between text-[11px] text-muted"><span>{message.senderType === 'STAFF' ? 'Staff' : 'Customer'}</span><time>{new Date(message.at).toLocaleString()}</time></div><p className="whitespace-pre-wrap text-sm text-ink">{message.text || '(attachment)'}</p>{message.attachments.map((file)=><a key={file.telegramFileId} className="mt-2 block text-xs text-emerald-400 underline" href={`/api/v1/support/tickets/${ticket.id}/attachments/${encodeURIComponent(file.telegramFileId)}`} target="_blank" rel="noreferrer">{file.fileName || 'Open attachment'}</a>)}</article>)}</div>{ticket.status !== TicketStatus.CLOSED && <form className="space-y-3 border-t border-border p-4" onSubmit={(e)=>{e.preventDefault();sendReply.mutate();}}><Textarea aria-label="Reply to customer" placeholder="Write a reply…" value={reply} onChange={(e)=>setReply(e.target.value)} required maxLength={2000} /><div className="flex justify-end"><Button type="submit" disabled={sendReply.isPending || !reply.trim()}>Send reply</Button></div></form>}</>}
    </aside></div>}
  </div>;
}
