'use client';

import {
  AnnouncementAudience,
  AnnouncementButtonType,
  AnnouncementStatus,
  Permission,
} from '@dsdukan/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Megaphone,
  RefreshCw,
  Send,
  Sparkles,
  Users,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AccessDenied } from '@/components/ui/access-denied';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { ApiError, apiFetch } from '@/lib/api-client';
import { useAuth, usePermissions } from '@/lib/auth-context';
import { cn } from '@/lib/cn';

interface AnnouncementItem {
  id: string;
  title: string;
  messageHtml: string;
  bannerImageUrl: string | null;
  audience: AnnouncementAudience;
  customTelegramIds: string[];
  buttonType: AnnouncementButtonType;
  buttonText: string | null;
  buttonProductId: string | null;
  buttonUrl: string | null;
  status: AnnouncementStatus;
  totalRecipients: number;
  sentCount: number;
  blockedCount: number;
  failedCount: number;
  lastError: string | null;
  createdByStaffId: string;
  createdByEmail: string;
  startedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface AnnouncementsListResponse {
  items: AnnouncementItem[];
  total: number;
  page: number;
  limit: number;
}

interface ProductSummary {
  id: string;
  name: string;
  isActive: boolean;
}

const AUDIENCE_LABELS: Record<AnnouncementAudience, string> = {
  [AnnouncementAudience.ALL_ACTIVE]: 'All Active Users',
  [AnnouncementAudience.ACTIVE_LAST_30D]: 'Active in Last 30 Days',
  [AnnouncementAudience.HAS_BALANCE]: 'Users with Wallet Balance > 0',
  [AnnouncementAudience.CUSTOM_TELEGRAM_IDS]: 'Specific Telegram IDs',
};

const BUTTON_TYPE_LABELS: Record<AnnouncementButtonType, string> = {
  [AnnouncementButtonType.NONE]: 'No Button',
  [AnnouncementButtonType.STORE]: 'Open Store Catalog',
  [AnnouncementButtonType.PRODUCT]: 'Open Specific Product',
  [AnnouncementButtonType.URL]: 'External Link (URL)',
};

function parseCustomIds(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter((s) => /^\d{5,20}$/.test(s)),
    ),
  );
}

function statusBadgeVariant(
  status: AnnouncementStatus,
): 'default' | 'success' | 'warning' | 'danger' | 'info' {
  switch (status) {
    case AnnouncementStatus.COMPLETED:
      return 'success';
    case AnnouncementStatus.SENDING:
      return 'info';
    case AnnouncementStatus.QUEUED:
      return 'warning';
    case AnnouncementStatus.FAILED:
      return 'danger';
    case AnnouncementStatus.CANCELLED:
    default:
      return 'default';
  }
}

/** Strips HTML tags for safe plain-text preview snippets in history table. */
function stripHtmlPreview(html: string): string {
  return html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

/** Formats Telegram-supported simple HTML tags into React elements safely without innerHTML. */
function renderSafeTelegramPreview(input: string): React.ReactNode {
  if (!input.trim()) {
    return (
      <span className="italic text-slate-500">
        Your announcement message will appear here...
      </span>
    );
  }
  const lines = input.split('\n');
  const tokenRegex = /<(b|strong|i|em|u|s|code)>([\s\S]*?)<\/\1>|<a\s+href="([^"]+)">([\s\S]*?)<\/a>/gi;

  return lines.map((line, lineIdx) => {
    const parts: React.ReactNode[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    tokenRegex.lastIndex = 0;

    while ((match = tokenRegex.exec(line)) !== null) {
      if (match.index > lastIndex) {
        parts.push(line.slice(lastIndex, match.index));
      }
      const tag = match[1]?.toLowerCase();
      const content = match[2] ?? '';
      const href = match[3];
      const linkLabel = match[4] ?? '';
      const key = `${lineIdx}-${match.index}`;

      if (tag === 'b' || tag === 'strong') {
        parts.push(
          <strong key={key} className="font-semibold text-white">
            {content}
          </strong>,
        );
      } else if (tag === 'i' || tag === 'em') {
        parts.push(
          <em key={key} className="italic">
            {content}
          </em>,
        );
      } else if (tag === 'u') {
        parts.push(
          <span key={key} className="underline">
            {content}
          </span>,
        );
      } else if (tag === 's') {
        parts.push(
          <span key={key} className="line-through opacity-75">
            {content}
          </span>,
        );
      } else if (tag === 'code') {
        parts.push(
          <code
            key={key}
            className="rounded bg-slate-900/80 px-1 py-0.5 font-mono text-xs text-cyan-300"
          >
            {content}
          </code>,
        );
      } else if (href) {
        parts.push(
          <span key={key} className="text-sky-400 underline">
            {linkLabel}
          </span>,
        );
      }
      lastIndex = tokenRegex.lastIndex;
    }

    if (lastIndex < line.length) {
      parts.push(line.slice(lastIndex));
    }

    return (
      <span key={lineIdx}>
        {parts}
        {lineIdx < lines.length - 1 && <br />}
      </span>
    );
  });
}

export default function AnnouncementsPage() {
  const { staff } = useAuth();
  const { can } = usePermissions();
  const queryClient = useQueryClient();
  const allowed = can(Permission.ANNOUNCEMENTS_MANAGE);

  const [title, setTitle] = useState('');
  const [messageHtml, setMessageHtml] = useState('');
  const [bannerImageUrl, setBannerImageUrl] = useState('');
  const [bannerLoadFailed, setBannerLoadFailed] = useState(false);
  const [buttonType, setButtonType] = useState<AnnouncementButtonType>(
    AnnouncementButtonType.STORE,
  );
  const [buttonText, setButtonText] = useState('🛍 Open Store');
  const [buttonProductId, setButtonProductId] = useState('');
  const [buttonUrl, setButtonUrl] = useState('');
  const [audience, setAudience] = useState<AnnouncementAudience>(AnnouncementAudience.ALL_ACTIVE);
  const [customIdsRaw, setCustomIdsRaw] = useState('');
  const [testTelegramId, setTestTelegramId] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null,
  );
  const messageRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (staff?.telegramUserId && !testTelegramId) {
      setTestTelegramId(staff.telegramUserId);
    }
  }, [staff?.telegramUserId, testTelegramId]);

  useEffect(() => {
    setBannerLoadFailed(false);
  }, [bannerImageUrl]);

  const parsedCustomIds = useMemo(() => parseCustomIds(customIdsRaw), [customIdsRaw]);
  const hasBanner = Boolean(bannerImageUrl.trim());
  const maxMessageChars = hasBanner ? 1024 : 4096;
  const isOverLimit = messageHtml.trim().length > maxMessageChars;

  const productsQuery = useQuery({
    queryKey: ['catalog', 'products', 'announcements-picker'],
    enabled: allowed,
    queryFn: () => apiFetch<{ items: ProductSummary[] }>('/catalog/products'),
  });

  const activeProducts = useMemo(
    () => (productsQuery.data?.items ?? []).filter((p) => p.isActive),
    [productsQuery.data],
  );

  const listQuery = useQuery({
    queryKey: ['announcements', 'list'],
    enabled: allowed,
    queryFn: () => apiFetch<AnnouncementsListResponse>('/announcements?page=1&limit=25'),
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      const hasActive = items.some(
        (item) =>
          item.status === AnnouncementStatus.QUEUED || item.status === AnnouncementStatus.SENDING,
      );
      return hasActive ? 4000 : false;
    },
  });

  const estimateQuery = useQuery({
    queryKey: ['announcements', 'estimate', audience, parsedCustomIds.join(',')],
    enabled:
      allowed &&
      (audience !== AnnouncementAudience.CUSTOM_TELEGRAM_IDS || parsedCustomIds.length > 0),
    queryFn: () =>
      apiFetch<{ audience: AnnouncementAudience; estimatedRecipients: number }>(
        '/announcements/estimate',
        {
          method: 'POST',
          body: JSON.stringify({
            audience,
            customTelegramIds:
              audience === AnnouncementAudience.CUSTOM_TELEGRAM_IDS ? parsedCustomIds : [],
          }),
        },
      ),
  });

  const estimatedRecipients =
    audience === AnnouncementAudience.CUSTOM_TELEGRAM_IDS && parsedCustomIds.length === 0
      ? 0
      : (estimateQuery.data?.estimatedRecipients ?? null);

  const buildContentPayload = () => ({
    title: title.trim(),
    messageHtml: messageHtml.trim(),
    bannerImageUrl: bannerImageUrl.trim() || null,
    buttonType,
    buttonText: buttonType === AnnouncementButtonType.NONE ? null : buttonText.trim() || null,
    buttonProductId:
      buttonType === AnnouncementButtonType.PRODUCT ? buttonProductId.trim() || null : null,
    buttonUrl: buttonType === AnnouncementButtonType.URL ? buttonUrl.trim() || null : null,
  });

  const testMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ sent: true; targetTelegramId: string }>('/announcements/test', {
        method: 'POST',
        body: JSON.stringify({
          ...buildContentPayload(),
          targetTelegramId: testTelegramId.trim(),
        }),
      }),
    onSuccess: (res) => {
      setFeedback({
        kind: 'success',
        text: `Test announcement sent to Telegram ID ${res.targetTelegramId}.`,
      });
    },
    onError: (err) => {
      setFeedback({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to send test announcement.',
      });
    },
  });

  const sendMutation = useMutation({
    mutationFn: () =>
      apiFetch<AnnouncementItem>('/announcements', {
        method: 'POST',
        body: JSON.stringify({
          ...buildContentPayload(),
          audience,
          customTelegramIds:
            audience === AnnouncementAudience.CUSTOM_TELEGRAM_IDS ? parsedCustomIds : [],
        }),
      }),
    onSuccess: (created) => {
      setConfirmOpen(false);
      setFeedback({
        kind: 'success',
        text: `Broadcast "${created.title}" queued for ${created.totalRecipients} recipient(s).`,
      });
      setTitle('');
      setMessageHtml('');
      setBannerImageUrl('');
      void queryClient.invalidateQueries({ queryKey: ['announcements'] });
    },
    onError: (err) => {
      setConfirmOpen(false);
      setFeedback({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to queue announcement broadcast.',
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) =>
      apiFetch<AnnouncementItem>(`/announcements/${id}/cancel`, { method: 'POST' }),
    onSuccess: (updated) => {
      setFeedback({
        kind: 'success',
        text: `Broadcast "${updated.title}" cancelled.`,
      });
      void queryClient.invalidateQueries({ queryKey: ['announcements'] });
    },
    onError: (err) => {
      setFeedback({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to cancel broadcast.',
      });
    },
  });

  if (!allowed) {
    return <AccessDenied requiredPermission={Permission.ANNOUNCEMENTS_MANAGE} />;
  }

  const wrapSelection = (openTag: string, closeTag: string, placeholder: string) => {
    const el = messageRef.current;
    if (!el) {
      setMessageHtml((prev) => `${prev}${openTag}${placeholder}${closeTag}`);
      return;
    }
    const start = el.selectionStart ?? messageHtml.length;
    const end = el.selectionEnd ?? messageHtml.length;
    const selected = messageHtml.slice(start, end) || placeholder;
    const next = `${messageHtml.slice(0, start)}${openTag}${selected}${closeTag}${messageHtml.slice(end)}`;
    setMessageHtml(next);
  };

  const handleButtonTypeChange = (nextType: AnnouncementButtonType) => {
    setButtonType(nextType);
    if (nextType === AnnouncementButtonType.STORE && !buttonText.trim()) {
      setButtonText('🛍 Open Store');
    } else if (nextType === AnnouncementButtonType.PRODUCT && !buttonText.trim()) {
      setButtonText('⚡ View Offer');
    } else if (nextType === AnnouncementButtonType.URL && !buttonText.trim()) {
      setButtonText('🔗 Learn More');
    }
  };

  const handleReuse = (item: AnnouncementItem) => {
    setTitle(`${item.title} (Copy)`);
    setMessageHtml(item.messageHtml);
    setBannerImageUrl(item.bannerImageUrl ?? '');
    setButtonType(item.buttonType);
    setButtonText(item.buttonText ?? '');
    setButtonProductId(item.buttonProductId ?? '');
    setButtonUrl(item.buttonUrl ?? '');
    setAudience(item.audience);
    setCustomIdsRaw(item.customTelegramIds.join('\n'));
    setFeedback({ kind: 'success', text: `Loaded "${item.title}" into composer.` });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const canSendCore =
    title.trim().length >= 2 &&
    messageHtml.trim().length >= 1 &&
    !isOverLimit &&
    (buttonType === AnnouncementButtonType.NONE || Boolean(buttonText.trim())) &&
    (buttonType !== AnnouncementButtonType.PRODUCT || Boolean(buttonProductId.trim())) &&
    (buttonType !== AnnouncementButtonType.URL || /^https?:\/\//i.test(buttonUrl.trim()));

  const canTestSend = canSendCore && /^\d{5,20}$/.test(testTelegramId.trim());
  const canBroadcast =
    canSendCore &&
    estimatedRecipients !== null &&
    estimatedRecipients > 0 &&
    !sendMutation.isPending;

  const selectedProductName = activeProducts.find((p) => p.id === buttonProductId)?.name;

  return (
    <div className="space-y-6">
      {feedback && (
        <div
          role="status"
          className={cn(
            'flex items-center justify-between rounded-xl border px-4 py-3 text-sm',
            feedback.kind === 'success'
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/35 bg-rose-500/10 text-rose-300',
          )}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="ml-4 text-xs opacity-75 hover:opacity-100"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Megaphone className="h-4 w-4 text-emerald-400" />
              Compose Broadcast
            </CardTitle>
            <p className="mt-1 text-xs text-muted">
              Send promotional offers, flash sales, or important notices to Telegram users through
              the Customer Bot.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="ann-title" className="text-xs font-medium text-slate-300">
                Internal Title
              </label>
              <Input
                id="ann-title"
                placeholder="e.g. Weekend PUBG UC 10% Flash Offer"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={120}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="ann-message" className="text-xs font-medium text-slate-300">
                  Message (Telegram HTML)
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => wrapSelection('<b>', '</b>', 'bold text')}
                    className="rounded-md border border-border bg-[#0B1120] px-2 py-0.5 text-[11px] font-semibold text-slate-300 hover:border-emerald-500/40 hover:text-white"
                  >
                    B
                  </button>
                  <button
                    type="button"
                    onClick={() => wrapSelection('<i>', '</i>', 'italic text')}
                    className="rounded-md border border-border bg-[#0B1120] px-2 py-0.5 text-[11px] italic text-slate-300 hover:border-emerald-500/40 hover:text-white"
                  >
                    I
                  </button>
                  <button
                    type="button"
                    onClick={() => wrapSelection('<code>', '</code>', 'PROMO10')}
                    className="rounded-md border border-border bg-[#0B1120] px-2 py-0.5 font-mono text-[11px] text-slate-300 hover:border-emerald-500/40 hover:text-white"
                  >
                    {'</>'}
                  </button>
                  <button
                    type="button"
                    onClick={() => wrapSelection('<a href="https://">', '</a>', 'link')}
                    className="rounded-md border border-border bg-[#0B1120] px-2 py-0.5 text-[11px] text-slate-300 hover:border-emerald-500/40 hover:text-white"
                  >
                    Link
                  </button>
                </div>
              </div>
              <Textarea
                ref={messageRef}
                id="ann-message"
                rows={5}
                placeholder={'🎉 <b>Weekend Flash Offer!</b>\nGet instant UC & Diamonds with zero fee today.'}
                value={messageHtml}
                onChange={(e) => setMessageHtml(e.target.value)}
              />
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-muted">
                  Supports &lt;b&gt;, &lt;i&gt;, &lt;u&gt;, &lt;s&gt;, &lt;code&gt;, &lt;a href&gt;
                </span>
                <span className={cn(isOverLimit ? 'font-medium text-rose-400' : 'text-muted')}>
                  {messageHtml.trim().length} / {maxMessageChars} chars
                  {hasBanner ? ' (photo caption limit)' : ''}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ann-banner" className="text-xs font-medium text-slate-300">
                Banner Image URL (Optional)
              </label>
              <Input
                id="ann-banner"
                placeholder="https://example.com/offer-banner.jpg (or Telegram file_id)"
                value={bannerImageUrl}
                onChange={(e) => setBannerImageUrl(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-[#0B1120]/70 p-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="ann-btn-type" className="text-xs font-medium text-slate-300">
                  Inline Action Button
                </label>
                <Select
                  id="ann-btn-type"
                  value={buttonType}
                  onChange={(e) =>
                    handleButtonTypeChange(e.target.value as AnnouncementButtonType)
                  }
                >
                  {Object.entries(BUTTON_TYPE_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </div>

              {buttonType !== AnnouncementButtonType.NONE && (
                <div className="space-y-1.5">
                  <label htmlFor="ann-btn-text" className="text-xs font-medium text-slate-300">
                    Button Label
                  </label>
                  <Input
                    id="ann-btn-text"
                    placeholder="e.g. 🛍 Claim Offer"
                    value={buttonText}
                    onChange={(e) => setButtonText(e.target.value)}
                    maxLength={64}
                  />
                </div>
              )}

              {buttonType === AnnouncementButtonType.PRODUCT && (
                <div className="space-y-1.5 sm:col-span-2">
                  <label htmlFor="ann-btn-product" className="text-xs font-medium text-slate-300">
                    Target Product
                  </label>
                  <Select
                    id="ann-btn-product"
                    value={buttonProductId}
                    onChange={(e) => setButtonProductId(e.target.value)}
                  >
                    <option value="">Select a product...</option>
                    {activeProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              {buttonType === AnnouncementButtonType.URL && (
                <div className="space-y-1.5 sm:col-span-2">
                  <label htmlFor="ann-btn-url" className="text-xs font-medium text-slate-300">
                    Button URL
                  </label>
                  <Input
                    id="ann-btn-url"
                    placeholder="https://t.me/yourchannel or https://..."
                    value={buttonUrl}
                    onChange={(e) => setButtonUrl(e.target.value)}
                  />
                </div>
              )}
            </div>

            <div className="space-y-3 rounded-xl border border-border bg-[#0B1120]/70 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="ann-audience" className="text-xs font-medium text-slate-300">
                  Target Audience
                </label>
                <div className="flex items-center gap-2 text-xs">
                  <Users className="h-3.5 w-3.5 text-emerald-400" />
                  <span className="text-slate-300">
                    Estimated recipients:{' '}
                    <strong className="text-emerald-400">
                      {estimateQuery.isFetching
                        ? '...'
                        : estimatedRecipients !== null
                          ? estimatedRecipients
                          : '—'}
                    </strong>
                  </span>
                </div>
              </div>

              <Select
                id="ann-audience"
                value={audience}
                onChange={(e) => setAudience(e.target.value as AnnouncementAudience)}
              >
                {Object.entries(AUDIENCE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>

              {audience === AnnouncementAudience.CUSTOM_TELEGRAM_IDS && (
                <div className="space-y-1">
                  <Textarea
                    rows={3}
                    aria-label="Custom Telegram IDs"
                    placeholder="Paste Telegram user IDs separated by newline or comma (e.g. 123456789, 987654321)"
                    value={customIdsRaw}
                    onChange={(e) => setCustomIdsRaw(e.target.value)}
                  />
                  <p className="text-[11px] text-muted">
                    Detected {parsedCustomIds.length} valid unique Telegram ID(s). Blocked users are
                    automatically excluded.
                  </p>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex flex-1 items-end gap-2">
                <div className="flex-1 space-y-1">
                  <label htmlFor="ann-test-id" className="text-xs font-medium text-slate-300">
                    Test Telegram ID
                  </label>
                  <Input
                    id="ann-test-id"
                    placeholder="Your Telegram numeric ID"
                    value={testTelegramId}
                    onChange={(e) => setTestTelegramId(e.target.value)}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!canTestSend || testMutation.isPending}
                  onClick={() => testMutation.mutate()}
                >
                  <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
                  {testMutation.isPending ? 'Sending...' : 'Send Test'}
                </Button>
              </div>

              <Button
                type="button"
                variant="primary"
                disabled={!canBroadcast}
                onClick={() => setConfirmOpen(true)}
              >
                <Send className="h-3.5 w-3.5" />
                Broadcast Now
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Live Telegram Preview</CardTitle>
            <p className="mt-1 text-xs text-muted">
              How your message appears in the Customer Bot chat.
            </p>
          </CardHeader>
          <CardContent>
            <div className="rounded-2xl border border-slate-800 bg-[#070B14] p-4">
              <div className="max-w-sm space-y-1.5">
                <div className="overflow-hidden rounded-2xl rounded-tl-sm border border-slate-700/60 bg-[#152033] shadow-lg">
                  {hasBanner && (
                    <div className="relative bg-slate-900">
                      {/^https:\/\//i.test(bannerImageUrl.trim()) && !bannerLoadFailed ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={bannerImageUrl.trim()}
                          alt="Announcement banner preview"
                          onError={() => setBannerLoadFailed(true)}
                          className="max-h-48 w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-32 flex-col items-center justify-center gap-1.5 px-4 text-center text-xs text-slate-400">
                          <ImageIcon className="h-5 w-5 text-cyan-400" />
                          <span>
                            {bannerLoadFailed
                              ? 'Could not load preview image (verify HTTPS URL is public)'
                              : 'Telegram file_id banner attached'}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                  <div className="whitespace-pre-wrap break-words px-3.5 py-2.5 text-sm leading-relaxed text-slate-100">
                    {renderSafeTelegramPreview(messageHtml)}
                  </div>
                </div>

                {buttonType !== AnnouncementButtonType.NONE && buttonText.trim() && (
                  <div className="flex items-center justify-center gap-1.5 rounded-xl border border-slate-700/60 bg-[#1B2940] px-3 py-2 text-center text-xs font-medium text-sky-300">
                    <span>{buttonText.trim()}</span>
                    {buttonType === AnnouncementButtonType.URL && (
                      <ExternalLink className="h-3 w-3 opacity-80" />
                    )}
                  </div>
                )}

                {buttonType !== AnnouncementButtonType.NONE && (
                  <p className="pt-1 text-[11px] text-muted">
                    Button action:{' '}
                    {buttonType === AnnouncementButtonType.STORE
                      ? 'Opens Store Catalog'
                      : buttonType === AnnouncementButtonType.PRODUCT
                        ? selectedProductName
                          ? `Opens product "${selectedProductName}"`
                          : 'Select a product'
                        : buttonUrl.trim() || 'Enter URL'}
                  </p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-4">
          <div>
            <CardTitle>Broadcast History</CardTitle>
            <p className="mt-1 text-xs text-muted">
              Live delivery counters auto-refresh while broadcasts are sending.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void listQuery.refetch()}
            disabled={listQuery.isFetching}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', listQuery.isFetching && 'animate-spin')} />
            Refresh
          </Button>
        </CardHeader>
        <CardContent>
          {listQuery.isLoading ? (
            <p className="py-6 text-center text-sm text-muted">Loading announcements...</p>
          ) : (listQuery.data?.items ?? []).length === 0 ? (
            <p className="py-8 text-center text-sm text-muted">
              No announcements sent yet. Compose your first offer or update above.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Announcement</TableHead>
                  <TableHead>Audience</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Delivery</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(listQuery.data?.items ?? []).map((item) => {
                  const processed = item.sentCount + item.blockedCount + item.failedCount;
                  const pct =
                    item.totalRecipients > 0
                      ? Math.min(100, Math.round((processed / item.totalRecipients) * 100))
                      : 0;
                  const canCancel =
                    item.status === AnnouncementStatus.QUEUED ||
                    item.status === AnnouncementStatus.SENDING;

                  return (
                    <TableRow key={item.id}>
                      <TableCell className="max-w-xs">
                        <div className="flex items-center gap-1.5 font-medium text-ink">
                          {item.bannerImageUrl && (
                            <ImageIcon
                              className="h-3.5 w-3.5 shrink-0 text-cyan-400"
                              aria-label="Has banner"
                            />
                          )}
                          <span className="truncate">{item.title}</span>
                        </div>
                        <p className="truncate text-xs text-muted">
                          {stripHtmlPreview(item.messageHtml)}
                        </p>
                        {item.lastError && (
                          <p className="mt-0.5 truncate text-[11px] text-rose-400">
                            Last error: {item.lastError}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-slate-300">
                        {AUDIENCE_LABELS[item.audience]}
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusBadgeVariant(item.status)}>{item.status}</Badge>
                      </TableCell>
                      <TableCell className="min-w-[170px]">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="text-emerald-400">{item.sentCount} sent</span>
                            <span className="text-muted">
                              {processed} / {item.totalRecipients}
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                            <div
                              className="h-full rounded-full bg-emerald-500 transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="flex gap-2 text-[11px] text-muted">
                            <span>{item.blockedCount} blocked</span>
                            {item.failedCount > 0 && (
                              <span className="text-rose-400">{item.failedCount} failed</span>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted">
                        <div>{new Date(item.createdAt).toLocaleString()}</div>
                        <div className="text-[11px] text-slate-500">{item.createdByEmail}</div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => handleReuse(item)}
                            title="Load into composer"
                          >
                            <Copy className="h-3.5 w-3.5" />
                            Reuse
                          </Button>
                          {canCancel && (
                            <Button
                              type="button"
                              variant="danger"
                              size="sm"
                              disabled={cancelMutation.isPending}
                              onClick={() => cancelMutation.mutate(item.id)}
                            >
                              <Ban className="h-3.5 w-3.5" />
                              Cancel
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="Confirm Telegram Broadcast"
        description="This will immediately queue the announcement for delivery through the Customer Bot."
      >
        <div className="space-y-4">
          <div className="space-y-1.5 rounded-xl border border-border bg-[#0B1120] p-3 text-sm">
            <div className="flex justify-between">
              <span className="text-muted">Title</span>
              <span className="font-medium text-ink">{title.trim()}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Audience</span>
              <span className="text-ink">{AUDIENCE_LABELS[audience]}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">Estimated Recipients</span>
              <span className="font-semibold text-emerald-400">
                {estimatedRecipients ?? 0} user(s)
              </span>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmOpen(false)}
              disabled={sendMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={sendMutation.isPending}
              onClick={() => sendMutation.mutate()}
            >
              <Send className="h-3.5 w-3.5" />
              {sendMutation.isPending ? 'Queueing...' : 'Confirm & Send'}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
