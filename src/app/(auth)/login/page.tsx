'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Lock, Mail, KeyRound, ArrowRight } from 'lucide-react';
import { Button, Card, Input, useToast } from '@/components/ui/primitives';
import { apiFetch } from '@/lib/api-client';
import type { SessionUser } from '@/lib/types';

export default function LoginPage() {
  const router = useRouter();
  const { notify } = useToast();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // First-login password reset state
  const [requiresReset, setRequiresReset] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError('Please enter your corporate email and password.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ user: SessionUser; mustResetPassword?: boolean }>(
        '/api/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
        }
      );

      if (res.mustResetPassword || res.user?.mustResetPassword) {
        setRequiresReset(true);
        notify({
          title: 'Password update required',
          description: 'Please set a new strong password for your AMOGE account.',
          kind: 'warning',
        });
        return;
      }

      window.location.assign('/projects');
      return;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in. Please check your credentials.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (newPassword.length < 10) {
      setError('New password must be at least 10 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: password, newPassword }),
      });
      notify({
        title: 'Password updated',
        description: 'Welcome to the AMOGE Commercial Operations Platform.',
        kind: 'success',
      });
      window.location.assign('/projects');
      return;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update password.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-[#0b1f3a] via-[#10294a] to-[#0f3a3a] px-4 py-10">
      <div className="mb-6 flex flex-col items-center text-center text-white">
        <img
          src="/assets/amoge_logo_dark_bg.png"
          alt="AMO Green Energy Limited"
          className="mb-3 h-16 w-auto max-w-[300px] object-contain"
        />
        <h1 className="text-2xl font-bold tracking-tight">AMOGE Commercial Ops</h1>
      </div>

      <Card className="w-full max-w-md border-slate-200/80 shadow-2xl">
        <div className="p-6 sm:p-7">
          {!requiresReset ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">Sign in to your account</h2>
              </div>

              {error ? (
                <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {error}
                </div>
              ) : null}

              <div className="relative">
                <Mail className="pointer-events-none absolute top-[29px] left-3 h-4 w-4 text-slate-400" />
                <Input
                  label="Corporate Email"
                  type="email"
                  autoComplete="email"
                  placeholder="name@ge-bd.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="pl-9"
                  required
                />
              </div>

              <div className="relative">
                <Lock className="pointer-events-none absolute top-[29px] left-3 h-4 w-4 text-slate-400" />
                <Input
                  label="Password"
                  type="password"
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pl-9"
                  required
                />
              </div>

              <Button type="submit" variant="emerald" size="lg" className="w-full" loading={submitting}>
                Sign In
                <ArrowRight className="h-4 w-4" />
              </Button>
            </form>
          ) : (
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3">
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <h2 className="text-sm font-semibold text-amber-900">First-Login Password Reset</h2>
                  <p className="mt-0.5 text-xs text-amber-800">
                    For security, please replace your temporary password before continuing.
                  </p>
                </div>
              </div>

              {error ? (
                <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                  {error}
                </div>
              ) : null}

              <Input
                label="New Password (min 10 characters)"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Choose a strong password"
                required
              />

              <Input
                label="Confirm New Password"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                required
              />

              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => {
                    setRequiresReset(false);
                    setError(null);
                  }}
                >
                  Back
                </Button>
                <Button type="submit" variant="emerald" className="flex-1" loading={submitting}>
                  Update & Continue
                </Button>
              </div>
            </form>
          )}
        </div>
        <div className="border-t border-slate-100 bg-slate-50 px-6 py-3 text-center text-[11px] text-slate-500">
          Support: sakib.ahmed@ge-bd.com · +88029850836 · www.ge-bd.com
        </div>
      </Card>
    </div>
  );
}
