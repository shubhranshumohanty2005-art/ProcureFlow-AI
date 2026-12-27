import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Clock, KeyRound, Mail, RotateCw, ShieldCheck, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/app/AuthProvider';
import { api, ApiClientError } from '@/lib/api';
import {
  isFirebaseConfigured,
  signInWithFirebaseCustomToken,
  signInWithGoogleFirebase,
} from '@/lib/firebase';

function formatMmSs(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function LoginPage() {
  const { loginWithToken } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);
  const [expiresAtMs, setExpiresAtMs] = useState<number | null>(null);
  const [resendAvailableAtMs, setResendAvailableAtMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!otpSent) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [otpSent]);

  const expirySecondsLeft = expiresAtMs ? Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000)) : 0;
  const resendSecondsLeft = resendAvailableAtMs
    ? Math.max(0, Math.ceil((resendAvailableAtMs - nowMs) / 1000))
    : 0;
  const isCodeExpired = otpSent && expiresAtMs !== null && expirySecondsLeft <= 0;

  async function handleGoogleLogin() {
    setBusy(true);
    try {
      const idToken = await signInWithGoogleFirebase();
      await loginWithToken(idToken);
      toast.success('Signed in with Google');
      navigate('/dashboard');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Google sign-in failed');
    } finally {
      setBusy(false);
    }
  }

  async function requestOtp(isResend: boolean) {
    if (!email.trim() || busy) return;
    setBusy(true);
    setOtpError(null);
    try {
      const res = await api.post<{
        sent: boolean;
        expiresAt?: string;
        expiresInSeconds?: number;
        resendCooldownSeconds?: number;
      }>('/auth/otp/request', {
        email: email.trim(),
      });
      const now = Date.now();
      const expMs = res.expiresAt
        ? new Date(res.expiresAt).getTime()
        : now + (res.expiresInSeconds ?? 300) * 1000;
      const cooldownSec = res.resendCooldownSeconds ?? 60;
      setNowMs(now);
      setExpiresAtMs(expMs);
      setResendAvailableAtMs(now + cooldownSec * 1000);
      setCode('');
      setOtpSent(true);
      toast.success(
        isResend
          ? 'A new 6-digit verification code has been sent'
          : '6-digit verification code sent to your email',
      );
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'COOLDOWN') {
        const wait =
          typeof (err.details as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds ===
          'number'
            ? (err.details as { retryAfterSeconds: number }).retryAfterSeconds
            : 60;
        const now = Date.now();
        setNowMs(now);
        setResendAvailableAtMs(now + wait * 1000);
      }
      const msg = err instanceof Error ? err.message : 'Failed to send code';
      setOtpError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestOtp(e: React.FormEvent) {
    e.preventDefault();
    await requestOtp(false);
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    if (busy || code.length !== 6 || isCodeExpired) return;
    setBusy(true);
    setOtpError(null);
    try {
      const res = await api.post<{
        customToken: string | null;
      }>('/auth/otp/verify', { email: email.trim(), code: code.trim() });

      if (res.customToken && isFirebaseConfigured) {
        const idToken = await signInWithFirebaseCustomToken(res.customToken);
        await loginWithToken(idToken);
      } else {
        throw new Error('Authentication backend requires Firebase service account config.');
      }
      toast.success('Verified and signed in');
      navigate('/dashboard');
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'OTP_EXPIRED') setExpiresAtMs(Date.now());
        if (err.code === 'OTP_ALREADY_USED') setCode('');
      }
      const msg = err instanceof Error ? err.message : 'Verification failed';
      setOtpError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-background flex flex-col lg:flex-row">
      {/* Left branding panel */}
      <div className="hidden lg:flex lg:w-[44%] flex-col justify-between bg-[#0f172a] text-white p-12 relative overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,rgba(79,70,229,0.35),transparent_55%),radial-gradient(circle_at_80%_80%,rgba(16,185,129,0.18),transparent_50%)]" />
        <div className="relative z-10 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#4F46E5]">
            <Sparkles className="h-5 w-5" />
          </div>
          <span className="text-lg font-semibold tracking-tight">ProcureFlow AI</span>
        </div>
        <div className="relative z-10 space-y-6">
          <Badge className="bg-white/10 text-indigo-200 border border-white/10">
            Free-tier Cloudflare Workers · D1 · R2 · Workers AI
          </Badge>
          <h1 className="text-4xl font-semibold tracking-tight leading-tight">
            Autonomous procure-to-pay built for modern Indian finance teams.
          </h1>
          <p className="text-slate-300 text-sm leading-relaxed max-w-md">
            Multi-tenant approvals, 3-way invoice matching, deterministic fraud detection, vendor
            risk scoring, spend chat with charts, and early-payment optimization — stored cleanly in
            integer paise (INR).
          </p>
          <div className="grid grid-cols-3 gap-4 pt-4 border-t border-white/10 text-xs">
            <div>
              <div className="text-xl font-semibold text-white">3-Way</div>
              <div className="text-slate-400">PO / GRN / Invoice Match</div>
            </div>
            <div>
              <div className="text-xl font-semibold text-emerald-400">100%</div>
              <div className="text-slate-400">Audit-logged state transitions</div>
            </div>
            <div>
              <div className="text-xl font-semibold text-indigo-300">6 Roles</div>
              <div className="text-slate-400">Strict server-side RBAC</div>
            </div>
          </div>
        </div>
        <div className="relative z-10 text-xs text-slate-400 flex items-center gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-400" />
          AI extracts, drafts & explains. Calculations and fraud flags are strictly deterministic.
        </div>
      </div>

      {/* Right auth card */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md space-y-6">
          <div className="lg:hidden flex items-center gap-2 mb-4">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#4F46E5] text-white">
              <Sparkles className="h-4 w-4" />
            </div>
            <span className="font-semibold text-foreground">ProcureFlow AI</span>
          </div>

          <Card>
            <CardHeader>
              <CardTitle className="text-lg">Sign in to your workspace</CardTitle>
              <CardDescription>
                Continue with Google or a 6-digit single-use email code.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Button
                variant="outline"
                className="w-full justify-center"
                onClick={() => void handleGoogleLogin()}
                disabled={busy || !isFirebaseConfigured}
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
                {isFirebaseConfigured ? 'Continue with Google' : 'Google Sign-In (add Firebase keys)'}
              </Button>

              <div className="relative flex items-center py-1">
                <div className="flex-1 border-t border-border" />
                <span className="px-3 text-[11px] uppercase text-muted">or email OTP</span>
                <div className="flex-1 border-t border-border" />
              </div>

              {!otpSent ? (
                <form onSubmit={(e) => void handleRequestOtp(e)} className="space-y-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="email">Work email</Label>
                    <Input
                      id="email"
                      type="email"
                      placeholder="you@company.in"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </div>
                  <Button type="submit" className="w-full" disabled={busy}>
                    <Mail className="h-4 w-4" />
                    Send 6-digit code
                  </Button>
                </form>
              ) : (
                <form onSubmit={(e) => void handleVerifyOtp(e)} className="space-y-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="otp">Enter 6-digit code sent to {email}</Label>
                      {expiresAtMs !== null && (
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-medium tabular-nums shrink-0 ${
                            isCodeExpired
                              ? 'text-rose-600 dark:text-rose-400'
                              : expirySecondsLeft <= 60
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-muted'
                          }`}
                        >
                          <Clock className="h-3 w-3" />
                          {isCodeExpired
                            ? 'Expired'
                            : `Expires in ${formatMmSs(expirySecondsLeft)}`}
                        </span>
                      )}
                    </div>
                    <Input
                      id="otp"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="123456"
                      className="font-mono tracking-widest text-center text-base"
                      value={code}
                      onChange={(e) => {
                        setCode(e.target.value.replace(/\D/g, ''));
                        if (otpError) setOtpError(null);
                      }}
                      disabled={busy || isCodeExpired}
                      required
                    />
                  </div>
                  {otpError && (
                    <p
                      role="alert"
                      className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                    >
                      {otpError}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        setOtpSent(false);
                        setCode('');
                        setOtpError(null);
                        setExpiresAtMs(null);
                        setResendAvailableAtMs(null);
                      }}
                    >
                      Change email
                    </Button>
                    <Button
                      type="submit"
                      className="flex-1"
                      disabled={busy || code.length !== 6 || isCodeExpired}
                    >
                      <KeyRound className="h-4 w-4" />
                      Verify &amp; Sign in
                    </Button>
                  </div>
                  <div className="flex items-center justify-between pt-1 text-xs">
                    <span className="text-muted">Didn&apos;t receive the code?</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={busy || resendSecondsLeft > 0}
                      onClick={() => void requestOtp(true)}
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                      {resendSecondsLeft > 0 ? `Resend code (${resendSecondsLeft}s)` : 'Resend code'}
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
