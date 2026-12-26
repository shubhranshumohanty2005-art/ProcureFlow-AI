import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowRight, KeyRound, Mail, ShieldCheck, Sparkles, UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { useAuth } from '@/app/AuthProvider';
import { api } from '@/lib/api';
import {
  isFirebaseConfigured,
  signInWithFirebaseCustomToken,
  signInWithGoogleFirebase,
} from '@/lib/firebase';

const DEMO_USERS = [
  { email: 'admin@acme.in', name: 'Ananya Rao', role: 'Admin', desc: 'Full platform & fraud controls' },
  { email: 'manager@acme.in', name: 'Vikram Mehta', role: 'Manager', desc: 'Approvals & team budget' },
  { email: 'finance@acme.in', name: 'Priya Sharma', role: 'Finance', desc: 'Invoices, match & payments' },
  { email: 'warehouse@acme.in', name: 'Karthik Nair', role: 'Warehouse', desc: 'Goods receipts & inventory' },
  { email: 'employee@acme.in', name: 'Rohan Verma', role: 'Employee', desc: 'Create purchase requests' },
  { email: 'vendor@techcore.in', name: 'Deepak Joshi', role: 'Vendor', desc: 'Vendor portal & quotes' },
];

export function LoginPage() {
  const { loginWithDemoEmail, loginWithToken } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  async function handleRequestOtp(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setBusy(true);
    try {
      const res = await api.post<{ sent: boolean; devCode?: string }>('/auth/otp/request', {
        email: email.trim(),
      });
      setOtpSent(true);
      if (res.devCode) setDevCode(res.devCode);
      toast.success('6-digit verification code sent to your email');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send code');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api.post<{
        customToken: string | null;
        demoBearerToken?: string;
      }>('/auth/otp/verify', { email: email.trim(), code: code.trim() });

      if (res.customToken && isFirebaseConfigured) {
        const idToken = await signInWithFirebaseCustomToken(res.customToken);
        await loginWithToken(idToken);
      } else if (res.demoBearerToken) {
        await loginWithToken(res.demoBearerToken);
      } else {
        throw new Error('Authentication backend requires Firebase service account config.');
      }
      toast.success('Verified and signed in');
      navigate('/dashboard');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleDemoClick(demoEmail: string) {
    setBusy(true);
    try {
      await loginWithDemoEmail(demoEmail);
      toast.success(`Signed in as ${demoEmail}`);
      navigate('/dashboard');
    } catch {
      toast.error('Demo sign-in failed. Ensure local D1 is migrated and seeded.');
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
                  {devCode && (
                    <div className="rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                      Local demo OTP code: <strong className="font-mono tracking-widest">{devCode}</strong>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="otp">Enter 6-digit code sent to {email}</Label>
                    <Input
                      id="otp"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="123456"
                      className="font-mono tracking-widest text-center text-base"
                      value={code}
                      onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                      required
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" onClick={() => setOtpSent(false)}>
                      Change email
                    </Button>
                    <Button type="submit" className="flex-1" disabled={busy || code.length !== 6}>
                      <KeyRound className="h-4 w-4" />
                      Verify &amp; Sign in
                    </Button>
                  </div>
                </form>
              )}
            </CardContent>
          </Card>

          {/* Instant Demo Role Access */}
          {import.meta.env.VITE_DEMO_MODE !== 'false' && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <UserCheck className="h-4 w-4 text-[#4F46E5]" />
                  Explore Acme India Demo (6 roles)
                </CardTitle>
                <CardDescription>Click any persona to inspect the seeded workspace.</CardDescription>
              </CardHeader>
              <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {DEMO_USERS.map((u) => (
                  <button
                    key={u.email}
                    disabled={busy}
                    onClick={() => void handleDemoClick(u.email)}
                    className="flex flex-col items-start rounded-lg border border-border bg-surface p-2.5 text-left transition-colors hover:border-[#4F46E5] hover:bg-indigo-50/40 dark:hover:bg-indigo-950/30 cursor-pointer"
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="text-xs font-semibold text-foreground">{u.role}</span>
                      <ArrowRight className="h-3 w-3 text-muted" />
                    </div>
                    <span className="text-[11px] text-muted truncate w-full">{u.desc}</span>
                  </button>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
