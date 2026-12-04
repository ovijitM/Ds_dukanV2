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
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-rail text-white">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-lg font-semibold text-ink">DSDukan Operations Desk</h1>
            <p className="text-xs text-muted">Authorized staff authentication</p>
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
                className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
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
                    <p className="mt-1 text-xs text-red-600">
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
                    <p className="mt-1 text-xs text-red-600">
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
                    <p className="mt-1 text-xs text-red-600">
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
