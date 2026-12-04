'use client';

import { useEffect, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ApiError, apiFetch } from '@/lib/api-client';
import { useAuth } from '@/lib/auth-context';

interface TotpSetupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function TotpSetupDialog({ open, onOpenChange }: TotpSetupDialogProps) {
  const { staff, refreshMe } = useAuth();
  const [setupData, setSetupData] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || staff?.isTotpEnabled) {
      setSetupData(null);
      setCode('');
      setError(null);
      return;
    }

    let cancelled = false;
    setBusy(true);
    apiFetch<{ secret: string; otpauthUrl: string }>('/auth/totp/setup', { method: 'POST' })
      .then((res) => {
        if (!cancelled) setSetupData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : 'Unable to initialize 2FA setup');
        }
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, staff?.isTotpEnabled]);

  const handleEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!setupData) return;
    setError(null);
    setBusy(true);
    try {
      await apiFetch('/auth/totp/enable', {
        method: 'POST',
        body: JSON.stringify({ secret: setupData.secret, code }),
      });
      await refreshMe();
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Verification failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Two-factor authentication"
      description="Protect your admin session with an authenticator app (TOTP)."
    >
      {staff?.isTotpEnabled ? (
        <div className="space-y-3">
          <Badge variant="success">2FA is active on this account</Badge>
          <p className="text-xs text-muted">
            To rotate your authenticator secret, ask a Super Admin to reset 2FA from the Staff
            console.
          </p>
        </div>
      ) : (
        <form onSubmit={handleEnable} className="space-y-4">
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          {setupData ? (
            <>
              <div className="space-y-2 rounded-xl border border-border bg-[#0B1120] p-3">
                <p className="text-xs font-medium text-ink">Manual Base32 setup key</p>
                <p className="select-all break-all font-mono text-xs text-ink">{setupData.secret}</p>
                <p className="text-[11px] text-muted">
                  URI: <span className="break-all font-mono">{setupData.otpauthUrl}</span>
                </p>
              </div>

              <div>
                <label htmlFor="totp-enable-code" className="mb-1 block text-xs font-medium text-ink">
                  Confirm 6-digit code
                </label>
                <Input
                  id="totp-enable-code"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="000000"
                  className="font-mono tracking-widest"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </div>

              <div className="flex justify-end gap-2">
                <Button variant="outline" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy || code.length !== 6}>
                  {busy ? 'Enabling...' : 'Enable 2FA'}
                </Button>
              </div>
            </>
          ) : (
            <p className="text-xs text-muted">{busy ? 'Generating TOTP secret...' : 'Unavailable'}</p>
          )}
        </form>
      )}
    </Dialog>
  );
}
