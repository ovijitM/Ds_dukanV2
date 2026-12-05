'use client';

import { OrderBotStatus, Permission } from '@dsdukan/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AccessDenied } from '@/components/ui/access-denied';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';

interface Bot { id: string; name: string; botUsername: string; status: OrderBotStatus; isWebhookEnabled: boolean; }
interface Group { id: string; name: string; orderBotId: string; telegramChatId: string; isActive: boolean; assignedCategoryIds: string[]; }

export default function FulfillmentGroupsPage() {
  const { can } = usePermissions();
  const canManageBots = can(Permission.ORDER_BOTS_MANAGE);
  const canManageGroups = can(Permission.FULFILLMENT_GROUPS_MANAGE);
  const allowed = canManageBots || canManageGroups;
  const queryClient = useQueryClient();
  const [botName, setBotName] = useState('');
  const [botToken, setBotToken] = useState('');
  const [groupName, setGroupName] = useState('');
  const [chatId, setChatId] = useState('');
  const [threadId, setThreadId] = useState('');
  const [botId, setBotId] = useState('');
  const [notice, setNotice] = useState('');
  const bots = useQuery({ queryKey: ['order-bots'], enabled: allowed, queryFn: () => apiFetch<{items: Bot[]}>('/order-bots') });
  const groups = useQuery({ queryKey: ['fulfillment-groups'], enabled: allowed, queryFn: () => apiFetch<{items: Group[]}>('/fulfillment-groups') });
  const refresh = () => { void queryClient.invalidateQueries({ queryKey: ['order-bots'] }); void queryClient.invalidateQueries({ queryKey: ['fulfillment-groups'] }); };
  const createBot = useMutation({ mutationFn: () => apiFetch<Bot>('/order-bots', { method: 'POST', body: JSON.stringify({name: botName, token: botToken}) }), onSuccess: () => { setBotName(''); setBotToken(''); setNotice('Order Bot added.'); refresh(); }, onError: () => setNotice('Could not add the Order Bot. Check its name and token.') });
  const createGroup = useMutation({ mutationFn: () => apiFetch<Group>('/fulfillment-groups', { method: 'POST', body: JSON.stringify({name: groupName, orderBotId: botId, telegramChatId: chatId, messageThreadId: threadId ? Number(threadId) : null, isActive: true, assignedCategoryIds: []}) }), onSuccess: () => { setGroupName(''); setChatId(''); setThreadId(''); setNotice('Fulfillment group added.'); refresh(); }, onError: () => setNotice('Could not add the group. Check the Telegram chat ID and selected bot.') });
  const action = useMutation({ mutationFn: ({path, method, body}: {path: string; method: string; body?: object}) => apiFetch(path, {method, ...(body ? {body: JSON.stringify(body)} : {})}), onSuccess: () => { setNotice('Change saved.'); refresh(); }, onError: () => setNotice('Action failed. Review the connection and try again.') });
  if (!allowed) return <AccessDenied requiredPermission={Permission.FULFILLMENT_GROUPS_MANAGE} />;
  return <div className="space-y-5">
    <div><h1 className="text-xl font-semibold text-ink">Order Bots & fulfillment</h1><p className="mt-1 text-sm text-muted">Connect Telegram bots, route manual orders, and verify each destination.</p></div>
    {notice && <p role="status" className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted">{notice}</p>}
    <div className="grid gap-5 xl:grid-cols-2">
      {canManageBots && <Card className="p-5"><h2 className="text-sm font-semibold text-ink">Add an Order Bot</h2><p className="mb-4 mt-1 text-xs text-muted">Bot tokens are write-only and never shown after saving.</p>
        <form className="space-y-3" onSubmit={(e) => {e.preventDefault(); createBot.mutate();}}><Input aria-label="Bot name" placeholder="Bot name" value={botName} onChange={(e)=>setBotName(e.target.value)} required /><Input aria-label="Telegram bot token" placeholder="Telegram bot token" type="password" autoComplete="new-password" value={botToken} onChange={(e)=>setBotToken(e.target.value)} required /><Button type="submit" disabled={createBot.isPending}>Add bot</Button></form>
        <div className="mt-6 space-y-2"><h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Connected bots</h3>{bots.isLoading ? <p className="text-sm text-muted">Loading bots…</p> : (bots.data?.items ?? []).map((bot) => <div key={bot.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-rail/60 p-3"><div><p className="text-sm font-medium text-ink">{bot.name} {bot.botUsername ? <span className="text-muted">@{bot.botUsername}</span> : null}</p><Badge variant={bot.status === OrderBotStatus.ACTIVE ? 'success' : 'default'}>{bot.status}</Badge></div><div className="flex gap-2"><Button size="sm" variant="outline" onClick={()=>action.mutate({path:`/order-bots/${bot.id}/test`,method:'POST'})}>Test</Button><Button size="sm" variant="outline" onClick={()=>action.mutate({path:`/order-bots/${bot.id}`,method:'PATCH',body:{status:bot.status === OrderBotStatus.ACTIVE ? OrderBotStatus.INACTIVE : OrderBotStatus.ACTIVE}})}>{bot.status === OrderBotStatus.ACTIVE ? 'Pause' : 'Activate'}</Button><Button size="sm" variant="outline" onClick={()=>{const token=window.prompt('Enter the replacement Telegram bot token'); if(token) action.mutate({path:`/order-bots/${bot.id}/rotate-token`,method:'POST',body:{token}});}}>Rotate token</Button></div></div>)}</div>
      </Card>}
      {canManageGroups && <Card className="p-5"><h2 className="text-sm font-semibold text-ink">Add a fulfillment group</h2><p className="mb-4 mt-1 text-xs text-muted">Choose the order bot that will post claims into the staff group.</p>
        <form className="space-y-3" onSubmit={(e)=>{e.preventDefault(); createGroup.mutate();}}><Input aria-label="Group name" placeholder="Group name" value={groupName} onChange={(e)=>setGroupName(e.target.value)} required /><Select aria-label="Order Bot" value={botId} onChange={(e)=>setBotId(e.target.value)} required><option value="">Select Order Bot</option>{(bots.data?.items ?? []).map((bot)=><option key={bot.id} value={bot.id}>{bot.name}</option>)}</Select><Input aria-label="Telegram group chat ID" placeholder="Telegram group chat ID (for example -100...)" value={chatId} onChange={(e)=>setChatId(e.target.value)} required /><Input aria-label="Topic ID" placeholder="Topic ID (optional)" inputMode="numeric" value={threadId} onChange={(e)=>setThreadId(e.target.value)} /><Button type="submit" disabled={createGroup.isPending || !botId}>Add group</Button></form>
        <div className="mt-6 space-y-2"><h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Fulfillment groups</h3>{groups.isLoading ? <p className="text-sm text-muted">Loading groups…</p> : (groups.data?.items ?? []).map((group)=><div key={group.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-rail/60 p-3"><div><p className="text-sm font-medium text-ink">{group.name}</p><p className="font-mono text-xs text-muted">{group.telegramChatId}</p></div><div className="flex gap-2"><Badge variant={group.isActive ? 'success' : 'default'}>{group.isActive ? 'ACTIVE' : 'INACTIVE'}</Badge><Button size="sm" variant="outline" onClick={()=>action.mutate({path:`/fulfillment-groups/${group.id}/test-post`,method:'POST'})}>Test post</Button><Button size="sm" variant="outline" onClick={()=>action.mutate({path:`/fulfillment-groups/${group.id}/sla`,method:'GET'})}>Refresh SLA</Button></div></div>)}</div>
      </Card>}
    </div>
  </div>;
}
