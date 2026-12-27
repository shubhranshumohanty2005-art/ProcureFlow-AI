import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Building2, MailOpen } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { api } from '@/lib/api';
import { useAuth } from '@/app/AuthProvider';

export function OnboardingPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { refreshUser } = useAuth();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [inviteToken, setInviteToken] = useState(params.get('invite') ?? '');
  const [busy, setBusy] = useState(false);

  async function handleCreateOrg(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/auth/onboarding/org', { name, slug });
      await refreshUser();
      toast.success('Organization created');
      navigate('/dashboard');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create organization');
    } finally {
      setBusy(false);
    }
  }

  async function handleAcceptInvite(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/auth/onboarding/invite/accept', { token: inviteToken.trim() });
      await refreshUser();
      toast.success('Joined organization');
      navigate('/dashboard');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Invalid or expired invite');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl py-12 px-4 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Welcome to ProcureFlow AI</h1>
        <p className="text-sm text-muted mt-1">Create your company workspace or accept a team invitation.</p>
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><Building2 className="h-4 w-4 text-[#4F46E5]" /> Create Organization</CardTitle>
            <CardDescription>Set up a new isolated multi-tenant workspace.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleCreateOrg(e)} className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="org-name">Company name</Label>
                <Input
                  id="org-name"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
                  }}
                  placeholder="Your Company Pvt Ltd"
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="org-slug">Workspace URL slug</Label>
                <Input id="org-slug" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="your-company" required />
              </div>
              <Button type="submit" className="w-full" disabled={busy}>Create Workspace</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><MailOpen className="h-4 w-4 text-emerald-600" /> Accept Invite</CardTitle>
            <CardDescription>Paste the invite token from your email.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleAcceptInvite(e)} className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="invite-token">Invite token</Label>
                <Input id="invite-token" value={inviteToken} onChange={(e) => setInviteToken(e.target.value)} placeholder="Paste token..." required />
              </div>
              <Button type="submit" variant="outline" className="w-full" disabled={busy}>Join Organization</Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
