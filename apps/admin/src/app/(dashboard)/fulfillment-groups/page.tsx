'use client';

import { OrderBotStatus, Permission } from '@dsdukan/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Bot,
  KeyRound,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Send,
  Workflow,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { FulfillmentGroupModal } from '@/components/fulfillment-groups/fulfillment-group-modal';
import { OrderBotModal } from '@/components/fulfillment-groups/order-bot-modal';
import { RotateBotTokenModal } from '@/components/fulfillment-groups/rotate-bot-token-modal';
import {
  CategoryOption,
  FulfillmentGroupView,
  GroupSlaStats,
  OrderBotSafeView,
  ProductOption,
} from '@/components/fulfillment-groups/types';
import { AccessDenied } from '@/components/ui/access-denied';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ApiError, apiFetch } from '@/lib/api-client';
import { usePermissions } from '@/lib/auth-context';
import { cn } from '@/lib/cn';

function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

function botStatusVariant(status: OrderBotStatus): 'success' | 'danger' | 'default' {
  if (status === OrderBotStatus.ACTIVE) return 'success';
  if (status === OrderBotStatus.WEBHOOK_ERROR) return 'danger';
  return 'default';
}

export default function FulfillmentGroupsPage() {
  const { can } = usePermissions();
  const canManageBots = can(Permission.ORDER_BOTS_MANAGE);
  const canManageGroups = can(Permission.FULFILLMENT_GROUPS_MANAGE);
  const allowed = canManageBots || canManageGroups;
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<'bots' | 'groups'>(canManageBots ? 'bots' : 'groups');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const [botModalOpen, setBotModalOpen] = useState(false);
  const [editingBot, setEditingBot] = useState<OrderBotSafeView | null>(null);
  const [rotatingBot, setRotatingBot] = useState<OrderBotSafeView | null>(null);

  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<FulfillmentGroupView | null>(null);
  const [slaByGroup, setSlaByGroup] = useState<Record<string, GroupSlaStats>>({});
  const [offlineMessageDraft, setOfflineMessageDraft] = useState('');
  const [offlineMessageDirty, setOfflineMessageDirty] = useState(false);
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);

  const botsQuery = useQuery({
    queryKey: ['order-bots'],
    enabled: allowed,
    queryFn: () => apiFetch<{ items: OrderBotSafeView[] }>('/order-bots'),
  });

  const groupsQuery = useQuery({
    queryKey: ['fulfillment-groups'],
    enabled: allowed,
    queryFn: () =>
      apiFetch<{
        items: FulfillmentGroupView[];
        manualFulfillmentEnabled?: boolean;
        manualFulfillmentOfflineMessage?: string;
      }>('/fulfillment-groups'),
  });

  useEffect(() => {
    const serverMsg = groupsQuery.data?.manualFulfillmentOfflineMessage;
    if (serverMsg !== undefined && !offlineMessageDirty) {
      setOfflineMessageDraft(serverMsg);
    }
  }, [groupsQuery.data?.manualFulfillmentOfflineMessage, offlineMessageDirty]);

  const categoriesQuery = useQuery({
    queryKey: ['catalog', 'categories'],
    enabled: canManageGroups,
    queryFn: () => apiFetch<{ items: CategoryOption[] }>('/catalog/categories'),
  });

  const productsQuery = useQuery({
    queryKey: ['catalog', 'products'],
    enabled: canManageGroups,
    queryFn: () => apiFetch<{ items: ProductOption[] }>('/catalog/products'),
  });

  const categoryNameMap = useMemo(() => {
    const items = categoriesQuery.data?.items ?? [];
    const byId = new Map(items.map((c) => [c.id, c]));
    const map = new Map<string, string>();
    for (const cat of items) {
      const parent = cat.parentId ? byId.get(cat.parentId) : null;
      map.set(cat.id, parent ? `${parent.name} → ${cat.name}` : cat.name);
    }
    return map;
  }, [categoriesQuery.data]);

  const productNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const prod of productsQuery.data?.items ?? []) {
      map.set(prod.id, prod.name);
    }
    return map;
  }, [productsQuery.data]);

  const refreshAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['order-bots'] });
    void queryClient.invalidateQueries({ queryKey: ['fulfillment-groups'] });
    void queryClient.invalidateQueries({ queryKey: ['catalog', 'products'] });
  };

  const testBotMutation = useMutation({
    mutationFn: (id: string) => apiFetch<OrderBotSafeView>(`/order-bots/${id}/test`, { method: 'POST' }),
    onSuccess: (bot) => {
      setNotice({
        kind: bot.status === OrderBotStatus.ACTIVE ? 'ok' : 'error',
        text:
          bot.status === OrderBotStatus.ACTIVE
            ? `Order Bot "${bot.name}" (@${bot.botUsername}) is healthy.`
            : `Order Bot "${bot.name}" reported error: ${bot.lastError ?? 'health check failed'}`,
      });
      refreshAll();
    },
    onError: (err) =>
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Order Bot test failed.',
      }),
  });

  const toggleBotStatusMutation = useMutation({
    mutationFn: (bot: OrderBotSafeView) =>
      apiFetch<OrderBotSafeView>(`/order-bots/${bot.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status:
            bot.status === OrderBotStatus.ACTIVE
              ? OrderBotStatus.INACTIVE
              : OrderBotStatus.ACTIVE,
        }),
      }),
    onSuccess: (bot) => {
      setNotice({ kind: 'ok', text: `Order Bot "${bot.name}" is now ${bot.status}.` });
      refreshAll();
    },
    onError: (err) =>
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to update Order Bot status.',
      }),
  });

  const testPostMutation = useMutation({
    mutationFn: (group: FulfillmentGroupView) =>
      apiFetch<{ sent: true }>(`/fulfillment-groups/${group.id}/test-post`, { method: 'POST' }).then(
        () => group,
      ),
    onSuccess: (group) => {
      setNotice({ kind: 'ok', text: `Test message sent to "${group.name}".` });
    },
    onError: (err) =>
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Test post failed. Verify bot group admin access.',
      }),
  });

  const seedDefaultsMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ created: number; existing: number; total: number }>(
        '/fulfillment-groups/seed-defaults',
        { method: 'POST' },
      ),
    onSuccess: (res) => {
      setNotice({
        kind: 'ok',
        text: `Loaded ${res.total} default groups (${res.created} created, ${res.existing} already existed). Assign an Order Bot to each group, then add the bot or send /bind in Telegram.`,
      });
      refreshAll();
    },
    onError: (err) =>
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to load default fulfillment groups.',
      }),
  });

  const assignBotMutation = useMutation({
    mutationFn: ({ groupId, orderBotId }: { groupId: string; orderBotId: string | null }) =>
      apiFetch<FulfillmentGroupView>(`/fulfillment-groups/${groupId}`, {
        method: 'PATCH',
        body: JSON.stringify({ orderBotId }),
      }),
    onSuccess: (updated) => {
      const bound = updated.isTelegramBound ?? !updated.telegramChatId.startsWith('pending:');
      setNotice({
        kind: 'ok',
        text: updated.orderBotName
          ? bound
            ? `"${updated.name}" is now assigned to ${updated.orderBotName}.`
            : `"${updated.name}" assigned to ${updated.orderBotName}. Add that bot to the Telegram group (or send /bind) to activate.`
          : `Unassigned Order Bot from "${updated.name}".`,
      });
      refreshAll();
    },
    onError: (err) =>
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to assign Order Bot.',
      }),
  });

  const fetchSlaMutation = useMutation({
    mutationFn: async (groupId: string) => {
      const stats = await apiFetch<GroupSlaStats>(`/fulfillment-groups/${groupId}/sla`);
      return { groupId, stats };
    },
    onSuccess: ({ groupId, stats }) => {
      setSlaByGroup((prev) => ({ ...prev, [groupId]: stats }));
      setNotice({ kind: 'ok', text: 'Group SLA metrics refreshed.' });
    },
    onError: (err) =>
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to load SLA metrics.',
      }),
  });

  const toggleManualStatusMutation = useMutation({
    mutationFn: (payload: { enabled: boolean; offlineMessage?: string }) =>
      apiFetch<{
        manualFulfillmentEnabled: boolean;
        manualFulfillmentOfflineMessage: string;
      }>('/fulfillment-groups/manual-status', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      setOfflineMessageDraft(res.manualFulfillmentOfflineMessage);
      setOfflineMessageDirty(false);
      setNotice({
        kind: 'ok',
        text: res.manualFulfillmentEnabled
          ? 'All manual fulfillment groups are now ONLINE.'
          : 'All manual fulfillment groups are now OFFLINE. Auto-delivery products remain active.',
      });
      refreshAll();
    },
    onError: (err) =>
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to update manual fulfillment status.',
      }),
  });

  const toggleGroupActiveMutation = useMutation({
    mutationFn: ({ group, isActive }: { group: FulfillmentGroupView; isActive: boolean }) =>
      apiFetch<FulfillmentGroupView>(`/fulfillment-groups/${group.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive }),
      }),
    onSuccess: (updated) => {
      setNotice({
        kind: 'ok',
        text: `"${updated.name}" is now ${updated.isActive ? 'ON (Active)' : 'OFF (Inactive)'}.`,
      });
      refreshAll();
    },
    onError: (err) =>
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to toggle fulfillment group status.',
      }),
  });

  const bulkToggleGroupsMutation = useMutation({
    mutationFn: (payload: { groupIds: string[]; isActive: boolean }) =>
      apiFetch<{
        updatedCount: number;
        skippedCount: number;
        updatedIds: string[];
        skippedNames: string[];
        isActive: boolean;
      }>('/fulfillment-groups/bulk-active', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      const actionLabel = res.isActive ? 'ON' : 'OFF';
      const skipNote =
        res.skippedCount > 0
          ? ` (${res.skippedCount} skipped: not bound or Order Bot inactive)`
          : '';
      setNotice({
        kind: res.updatedCount > 0 ? 'ok' : 'error',
        text: `Switched ${res.updatedCount} fulfillment ${res.updatedCount === 1 ? 'group' : 'groups'} ${actionLabel}${skipNote}.`,
      });
      setSelectedGroupIds([]);
      refreshAll();
    },
    onError: (err) =>
      setNotice({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to bulk update fulfillment groups.',
      }),
  });

  if (!allowed) {
    return <AccessDenied requiredPermission={Permission.FULFILLMENT_GROUPS_MANAGE} />;
  }

  const bots = botsQuery.data?.items ?? [];
  const groups = groupsQuery.data?.items ?? [];
  const categories = categoriesQuery.data?.items ?? [];
  const products = productsQuery.data?.items ?? [];
  const manualFulfillmentEnabled = groupsQuery.data?.manualFulfillmentEnabled ?? true;
  const selectableGroupIds = groups
    .filter(
      (g) => (g.isTelegramBound ?? !g.telegramChatId.startsWith('pending:')) && Boolean(g.orderBotId),
    )
    .map((g) => g.id);
  const selectableSet = new Set(selectableGroupIds);
  const validSelectedIds = selectedGroupIds.filter((id) => selectableSet.has(id));
  const selectedSet = new Set(validSelectedIds);
  const allSelectableSelected =
    selectableGroupIds.length > 0 && validSelectedIds.length === selectableGroupIds.length;
  const boundGroupsCount = selectableGroupIds.length;
  const activeGroupsCount = groups.filter((g) => g.isActive).length;
  const inactiveBoundGroupsCount = Math.max(0, boundGroupsCount - activeGroupsCount);

  const toggleGroupSelection = (groupId: string) => {
    setSelectedGroupIds((prev) =>
      prev.includes(groupId) ? prev.filter((id) => id !== groupId) : [...prev, groupId],
    );
  };

  const handleToggleSelectAll = () => {
    if (allSelectableSelected) {
      setSelectedGroupIds([]);
    } else {
      setSelectedGroupIds(selectableGroupIds);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-ink">Order Bots & fulfillment routing</h1>
          <p className="mt-1 text-sm text-muted">
            Manage Telegram Order Bot runtimes, assign fulfillment groups, and monitor operator SLA.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canManageBots && (
            <Button
              variant={activeTab === 'bots' ? 'primary' : 'outline'}
              onClick={() => {
                setEditingBot(null);
                setBotModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              Add Order Bot
            </Button>
          )}
          {canManageGroups && (
            <Button
              variant={activeTab === 'groups' ? 'primary' : 'outline'}
              onClick={() => {
                setEditingGroup(null);
                setGroupModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              Add Fulfillment Group
            </Button>
          )}
        </div>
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

      {canManageGroups && (
        <Card
          className={cn(
            'p-4 sm:p-5 transition-colors',
            manualFulfillmentEnabled
              ? 'border-emerald-500/30 bg-gradient-to-r from-emerald-500/[0.06] via-surface to-surface'
              : 'border-rose-500/40 bg-gradient-to-r from-rose-500/[0.1] via-surface to-surface',
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <span
                className={cn(
                  'mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border',
                  manualFulfillmentEnabled
                    ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-400'
                    : 'border-rose-500/40 bg-rose-500/15 text-rose-400',
                )}
              >
                <Power className="h-5 w-5" />
              </span>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-ink">
                    All Manual Fulfillment Groups
                  </h2>
                  <Badge variant={manualFulfillmentEnabled ? 'success' : 'danger'}>
                    {manualFulfillmentEnabled ? 'ONLINE' : 'OFFLINE'}
                  </Badge>
                </div>
                <p className="text-xs text-muted">
                  {manualFulfillmentEnabled
                    ? `${activeGroupsCount} active · ${inactiveBoundGroupsCount} paused individually · ${boundGroupsCount} ready groups. Auto-delivery stays 24/7.`
                    : 'All manual top-up orders are paused while you are unavailable. Auto-delivery products remain open 24/7.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2.5 rounded-xl border border-border bg-[#0B1120] px-3 py-2">
                <span className="text-xs font-semibold text-ink">
                  {manualFulfillmentEnabled ? 'ON' : 'OFF'}
                </span>
                <Switch
                  aria-label="Toggle all manual fulfillment groups"
                  checked={manualFulfillmentEnabled}
                  disabled={toggleManualStatusMutation.isPending}
                  onCheckedChange={(checked) =>
                    toggleManualStatusMutation.mutate({
                      enabled: checked,
                      ...(offlineMessageDraft.trim()
                        ? { offlineMessage: offlineMessageDraft.trim() }
                        : {}),
                    })
                  }
                />
              </div>

              <Button
                size="sm"
                variant={manualFulfillmentEnabled ? 'danger' : 'primary'}
                disabled={toggleManualStatusMutation.isPending}
                onClick={() =>
                  toggleManualStatusMutation.mutate({
                    enabled: !manualFulfillmentEnabled,
                    ...(offlineMessageDraft.trim()
                      ? { offlineMessage: offlineMessageDraft.trim() }
                      : {}),
                  })
                }
              >
                <Power className="h-3.5 w-3.5" />
                {manualFulfillmentEnabled ? 'Turn All Off' : 'Turn All On'}
              </Button>
            </div>
          </div>

          <div className="mt-3.5 flex flex-col gap-2 border-t border-border/60 pt-3.5 sm:flex-row sm:items-center">
            <label
              htmlFor="manual-offline-message"
              className="shrink-0 text-xs font-medium text-muted"
            >
              Offline notice for customers:
            </label>
            <Input
              id="manual-offline-message"
              aria-label="Manual fulfillment offline message"
              placeholder="Message shown to customers when manual groups are turned off..."
              className="h-9 flex-1 text-xs"
              value={offlineMessageDraft}
              onChange={(e) => {
                setOfflineMessageDraft(e.target.value);
                setOfflineMessageDirty(true);
              }}
            />
            <Button
              size="sm"
              variant="outline"
              disabled={
                toggleManualStatusMutation.isPending ||
                !offlineMessageDirty ||
                offlineMessageDraft.trim().length === 0
              }
              onClick={() =>
                toggleManualStatusMutation.mutate({
                  enabled: manualFulfillmentEnabled,
                  offlineMessage: offlineMessageDraft.trim(),
                })
              }
            >
              Save Message
            </Button>
          </div>
        </Card>
      )}

      <div className="flex flex-wrap gap-2 border-b border-border pb-2">
        {canManageBots && (
          <button
            type="button"
            onClick={() => setActiveTab('bots')}
            className={cn(
              'inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors',
              activeTab === 'bots'
                ? 'border border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                : 'text-muted hover:bg-surface hover:text-ink',
            )}
          >
            <Bot className="h-4 w-4" />
            Order Bots Registry ({bots.length})
          </button>
        )}
        {canManageGroups && (
          <button
            type="button"
            onClick={() => setActiveTab('groups')}
            className={cn(
              'inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors',
              activeTab === 'groups'
                ? 'border border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
                : 'text-muted hover:bg-surface hover:text-ink',
            )}
          >
            <Workflow className="h-4 w-4" />
            Fulfillment Groups & Routing ({groups.length})
          </button>
        )}
      </div>

      {activeTab === 'bots' && canManageBots && (
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-ink">Connected Order Bots</h2>
              <p className="mt-0.5 text-xs text-muted">
                Tokens are encrypted with AES-256-GCM and never returned in API responses.
              </p>
            </div>
          </div>

          {botsQuery.isLoading ? (
            <p className="text-sm text-muted">Loading Order Bots...</p>
          ) : bots.length === 0 ? (
            <div className="rounded-xl border border-border bg-[#0B1120] p-5 text-sm text-muted">
              No Order Bots registered yet. Add an Order Bot to route manual fulfillment orders.
            </div>
          ) : (
            <div className="space-y-3">
              {bots.map((bot) => (
                <div
                  key={bot.id}
                  className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-border bg-[#0B1120] p-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-ink">{bot.name}</p>
                      <span className="font-mono text-xs text-muted">@{bot.botUsername}</span>
                      <Badge variant={botStatusVariant(bot.status)}>{bot.status}</Badge>
                      <Badge variant={bot.isWebhookEnabled ? 'info' : 'default'}>
                        {bot.isWebhookEnabled ? 'WEBHOOK' : 'POLLING'}
                      </Badge>
                    </div>
                    <p className="font-mono text-[11px] text-muted">
                      Bot ID: {bot.botTelegramId} · Health Check:{' '}
                      {bot.lastHealthCheckAt
                        ? new Date(bot.lastHealthCheckAt).toLocaleString()
                        : 'Never'}
                    </p>
                    {bot.lastError && (
                      <p className="text-xs text-rose-300">Last error: {bot.lastError}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={testBotMutation.isPending}
                      onClick={() => testBotMutation.mutate(bot.id)}
                    >
                      <Activity className="h-3.5 w-3.5" />
                      Test Connection
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setEditingBot(bot);
                        setBotModalOpen(true);
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Edit
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setRotatingBot(bot)}
                    >
                      <KeyRound className="h-3.5 w-3.5" />
                      Rotate Token
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={toggleBotStatusMutation.isPending}
                      onClick={() => toggleBotStatusMutation.mutate(bot)}
                    >
                      {bot.status === OrderBotStatus.ACTIVE ? 'Pause' : 'Activate'}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {activeTab === 'groups' && canManageGroups && (
        <Card className="p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-ink">Fulfillment Groups</h2>
              <p className="mt-0.5 text-xs text-muted">
                1) Load your 21 default groups · 2) Assign an Order Bot below · 3) Add that bot to the Telegram group or send /bind.
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={seedDefaultsMutation.isPending}
              onClick={() => seedDefaultsMutation.mutate()}
            >
              <Workflow className="h-3.5 w-3.5" />
              {seedDefaultsMutation.isPending ? 'Loading...' : 'Load 21 Default Groups'}
            </Button>
          </div>

          {groupsQuery.isLoading ? (
            <p className="text-sm text-muted">Loading fulfillment groups...</p>
          ) : groups.length === 0 ? (
            <div className="rounded-xl border border-border bg-[#0B1120] p-5 text-sm text-muted">
              No fulfillment groups configured yet. Click <b>Load 21 Default Groups</b> to set up all 21 preset groups automatically.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-[#0B1120] px-4 py-3">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
                    <input
                      type="checkbox"
                      aria-label="Select all manual groups"
                      className="h-4 w-4 rounded border-border bg-surface text-emerald-500 accent-emerald-500"
                      checked={allSelectableSelected}
                      disabled={selectableGroupIds.length === 0 || bulkToggleGroupsMutation.isPending}
                      onChange={handleToggleSelectAll}
                    />
                    <span>
                      {allSelectableSelected ? 'Unselect All' : 'Select All'} ({selectableGroupIds.length})
                    </span>
                  </label>
                  <span className="text-xs text-muted">
                    {validSelectedIds.length > 0
                      ? `${validSelectedIds.length} selected — unmark any group to skip`
                      : 'Select groups (or Select All, then unmark) to bulk switch ON / OFF'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {validSelectedIds.length > 0 && (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={bulkToggleGroupsMutation.isPending}
                      onClick={() => setSelectedGroupIds([])}
                    >
                      Clear
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={validSelectedIds.length === 0 || bulkToggleGroupsMutation.isPending}
                    onClick={() =>
                      bulkToggleGroupsMutation.mutate({
                        groupIds: validSelectedIds,
                        isActive: true,
                      })
                    }
                  >
                    <Power className="h-3.5 w-3.5" />
                    Switch Selected ON ({validSelectedIds.length})
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={validSelectedIds.length === 0 || bulkToggleGroupsMutation.isPending}
                    onClick={() =>
                      bulkToggleGroupsMutation.mutate({
                        groupIds: validSelectedIds,
                        isActive: false,
                      })
                    }
                  >
                    <Power className="h-3.5 w-3.5" />
                    Switch Selected OFF ({validSelectedIds.length})
                  </Button>
                </div>
              </div>

              {groups.map((group) => {
                const sla = slaByGroup[group.id];
                const isBound = group.isTelegramBound ?? !group.telegramChatId.startsWith('pending:');
                const isSelectable = isBound && Boolean(group.orderBotId);
                const isSelected = selectedSet.has(group.id);
                const assignedBot = bots.find((b) => b.id === group.orderBotId);
                return (
                  <div
                    key={group.id}
                    className={cn(
                      'space-y-3 rounded-xl border bg-[#0B1120] p-4 transition-colors',
                      isSelected ? 'border-emerald-500/50 bg-emerald-500/[0.04]' : 'border-border',
                    )}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${group.name}`}
                          title={
                            isSelectable
                              ? `Select ${group.name} for bulk ON/OFF`
                              : 'Assign an Order Bot and bind this group in Telegram (/bind) first'
                          }
                          className="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded border-border bg-surface text-emerald-500 accent-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
                          checked={isSelected}
                          disabled={!isSelectable || bulkToggleGroupsMutation.isPending}
                          onChange={() => toggleGroupSelection(group.id)}
                        />
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-ink">{group.name}</p>
                          {!group.orderBotId ? (
                            <Badge variant="warning">1. Assign Bot</Badge>
                          ) : !isBound ? (
                            <Badge variant="info">2. Send /bind in TG</Badge>
                          ) : (
                            <>
                              <Badge variant={group.isActive ? 'success' : 'default'}>
                                {group.isActive ? 'ACTIVE' : 'OFF'}
                              </Badge>
                              {!manualFulfillmentEnabled && group.isActive && (
                                <Badge variant="danger">PAUSED (ALL OFF)</Badge>
                              )}
                            </>
                          )}
                          {group.orderBotId && (
                            <Badge variant="info">
                              Bot: {group.orderBotName ?? group.orderBotId}
                            </Badge>
                          )}
                        </div>
                        <p className="font-mono text-xs text-muted">
                          {isBound ? (
                            <>
                              Chat ID: {group.telegramChatId}
                              {group.messageThreadId !== null ? ` · Topic #${group.messageThreadId}` : ''}
                            </>
                          ) : assignedBot ? (
                            <>Add @{assignedBot.botUsername} as Admin in Telegram group (or send /bind)</>
                          ) : (
                            <>Select an Order Bot on the right, then add it to the Telegram group</>
                          )}
                        </p>
                        {(group.assignedCategoryIds.length > 0 ||
                          (group.assignedProductIds?.length ?? 0) > 0) && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {group.assignedCategoryIds.map((catId) => (
                              <Badge key={`cat-${catId}`} variant="default">
                                {categoryNameMap.get(catId) ?? catId}
                              </Badge>
                            ))}
                            {(group.assignedProductIds ?? []).map((prodId) => (
                              <Badge key={`prod-${prodId}`} variant="info">
                                Variant: {productNameMap.get(prodId) ?? prodId}
                              </Badge>
                            ))}
                          </div>
                        )}
                      </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div
                          title={
                            !group.orderBotId || !isBound
                              ? 'Assign an Order Bot and bind this group in Telegram (/bind) before turning it ON'
                              : group.isActive
                                ? `Turn off ${group.name}`
                                : `Turn on ${group.name}`
                          }
                          className="flex items-center gap-2 rounded-xl border border-border bg-surface px-2.5 py-1.5"
                        >
                          <span
                            className={cn(
                              'text-[11px] font-semibold uppercase tracking-wider',
                              group.isActive ? 'text-emerald-400' : 'text-muted',
                            )}
                          >
                            {group.isActive ? 'ON' : 'OFF'}
                          </span>
                          <Switch
                            aria-label={`Toggle ${group.name} active status`}
                            checked={group.isActive}
                            disabled={
                              toggleGroupActiveMutation.isPending ||
                              !isBound ||
                              !group.orderBotId
                            }
                            onCheckedChange={(checked) =>
                              toggleGroupActiveMutation.mutate({
                                group,
                                isActive: checked,
                              })
                            }
                          />
                        </div>
                        <div className="w-56">
                          <Select
                            aria-label={`Assign Order Bot for ${group.name}`}
                            value={group.orderBotId ?? ''}
                            disabled={assignBotMutation.isPending}
                            onChange={(e) =>
                              assignBotMutation.mutate({
                                groupId: group.id,
                                orderBotId: e.target.value || null,
                              })
                            }
                          >
                            <option value="">Unassigned (Select Bot)</option>
                            {bots.map((bot) => (
                              <option key={bot.id} value={bot.id}>
                                {bot.name} (@{bot.botUsername})
                              </option>
                            ))}
                          </Select>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditingGroup(group);
                            setGroupModalOpen(true);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={testPostMutation.isPending || !isBound || !group.orderBotId}
                          onClick={() => testPostMutation.mutate(group)}
                        >
                          <Send className="h-3.5 w-3.5" />
                          Test Post
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={fetchSlaMutation.isPending || !isBound}
                          onClick={() => fetchSlaMutation.mutate(group.id)}
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          Refresh SLA
                        </Button>
                      </div>
                    </div>

                    <div className="grid gap-2 border-t border-border/60 pt-3 sm:grid-cols-3">
                      <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
                        <p className="text-[11px] uppercase tracking-wider text-muted">Avg Claim</p>
                        <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink">
                          {sla ? formatDurationMs(sla.avgClaimMs) : 'Click Refresh SLA'}
                        </p>
                      </div>
                      <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
                        <p className="text-[11px] uppercase tracking-wider text-muted">
                          Avg Complete
                        </p>
                        <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-ink">
                          {sla ? formatDurationMs(sla.avgCompleteMs) : '—'}
                        </p>
                      </div>
                      <div className="rounded-lg border border-border/70 bg-surface px-3 py-2">
                        <p className="text-[11px] uppercase tracking-wider text-muted">
                          Open Manual Orders
                        </p>
                        <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-emerald-400">
                          {sla ? sla.openCount : '—'}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      <OrderBotModal
        open={botModalOpen}
        onOpenChange={setBotModalOpen}
        editing={editingBot}
        onSaved={(message) => {
          setNotice({ kind: 'ok', text: message });
          refreshAll();
        }}
      />

      <RotateBotTokenModal
        open={Boolean(rotatingBot)}
        onOpenChange={(open) => {
          if (!open) setRotatingBot(null);
        }}
        bot={rotatingBot}
        onRotated={(message) => {
          setNotice({ kind: 'ok', text: message });
          refreshAll();
        }}
      />

      <FulfillmentGroupModal
        open={groupModalOpen}
        onOpenChange={setGroupModalOpen}
        bots={bots}
        categories={categories}
        products={products}
        editing={editingGroup}
        onSaved={(message) => {
          setNotice({ kind: 'ok', text: message });
          refreshAll();
        }}
      />
    </div>
  );
}
