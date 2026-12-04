'use client';

import { LoginDto, loginSchema, VerifyTotpDto, verifyTotpSchema } from '@dsdukan/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { ShieldCheck } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ApiError, apiFetch } from '@/lib/api-client';
import { StaffSession, useAuth } from '@/lib/auth-context';

type LoginResponse =
  | { requiresTotp: true; preAuthToken: string }
  | { requiresTotp: false; staff: StaffSession };

export default function LoginPage() {
  const router = useRouter();
  const { setStaffSession } = useAuth();
  const [preAuthToken, setPreAuthToken] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const loginForm = useForm<LoginDto>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const totpForm = useForm<VerifyTotpDto>({
    resolver: zodResolver(verifyTotpSchema),
    defaultValues: { preAuthToken: '', code: '' },
  });

  const onSubmitCredentials = async (values: LoginDto) => {
    setServerError(null);
    try {
      const res = await apiFetch<LoginResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify(values),
      });
      if (res.requiresTotp) {
        setPreAuthToken(res.preAuthToken);
        totpForm.setValue('preAuthToken', res.preAuthToken);
        return;
      }
      setStaffSession(res.staff);
      router.replace('/overview');
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Unable to sign in');
    }
  };

  const onSubmitTotp = async (values: VerifyTotpDto) => {
    setServerError(null);
    try {
      const res = await apiFetch<{ staff: StaffSession }>('/auth/verify-totp', {
        method: 'POST',
        body: JSON.stringify(values),
      });
      setStaffSession(res.staff);
      router.replace('/overview');
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : 'Invalid authenticator code');
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas bg-[radial-gradient(ellipse_at_top,_rgba(16,185,129,0.14),_transparent_55%)] px-4">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 text-white shadow-[0_0_24px_-6px_rgba(34,211,238,0.65)]">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight text-ink">DSDukan Pro</h1>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                OPS
              </span>
            </div>
            <p className="text-xs text-muted">
              Telegram Commerce Hub · Authorized staff authentication
            </p>
          </div>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{preAuthToken ? 'Two-factor verification' : 'Sign in'}</CardTitle>
          </CardHeader>
          <CardContent>
            {serverError && (
              <div
                role="alert"
                className="mb-4 rounded-xl border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-xs text-rose-300"
              >
                {serverError}
              </div>
            )}

            {!preAuthToken ? (
              <form onSubmit={loginForm.handleSubmit(onSubmitCredentials)} className="space-y-4">
                <div>
                  <label htmlFor="email" className="mb-1 block text-xs font-medium text-ink">
                    Staff email
                  </label>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    placeholder="admin@dsdukan.local"
                    {...loginForm.register('email')}
                  />
                  {loginForm.formState.errors.email && (
                    <p className="mt-1 text-xs text-rose-400">
                      {loginForm.formState.errors.email.message}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="password" className="mb-1 block text-xs font-medium text-ink">
                    Password
                  </label>
                  <Input
                    id="password"
                    type="password"
                    autoComplete="current-password"
                    {...loginForm.register('password')}
                  />
                  {loginForm.formState.errors.password && (
                    <p className="mt-1 text-xs text-rose-400">
                      {loginForm.formState.errors.password.message}
                    </p>
                  )}
                </div>

                <Button
                  type="submit"
                  className="w-full"
                  disabled={loginForm.formState.isSubmitting}
                >
                  {loginForm.formState.isSubmitting ? 'Signing in...' : 'Sign in'}
                </Button>
              </form>
            ) : (
              <form onSubmit={totpForm.handleSubmit(onSubmitTotp)} className="space-y-4">
                <p className="text-xs text-muted">
                  Enter the 6-digit code from your authenticator app to complete sign-in.
                </p>
                <div>
                  <label htmlFor="code" className="mb-1 block text-xs font-medium text-ink">
                    6-digit code
                  </label>
                  <Input
                    id="code"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="000000"
                    className="font-mono tracking-widest"
                    {...totpForm.register('code')}
                  />
                  {totpForm.formState.errors.code && (
                    <p className="mt-1 text-xs text-rose-400">
                      {totpForm.formState.errors.code.message}
                    </p>
                  )}
                </div>

                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1"
                    onClick={() => {
                      setPreAuthToken(null);
                      setServerError(null);
                    }}
                  >
                    Back
                  </Button>
                  <Button
                    type="submit"
                    className="flex-1"
                    disabled={totpForm.formState.isSubmitting}
                  >
                    {totpForm.formState.isSubmitting ? 'Verifying...' : 'Verify code'}
                  </Button>
                </div>
              </form>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
