import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Building2, Copy, MailPlus, Shield, Users } from 'lucide-react';
import { ROLES, ROLE_LABELS, type Role } from '@shared/constants.ts';
import { api } from '@/lib/api';
import { useAuth } from '@/app/AuthProvider';
import { PageHeader, LoadingState, ErrorState } from '@/components/shared/DataStates';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { formatDateIN } from '@/lib/utils';

interface MemberRow {
  membershipId: string;
  userId: string;
  email: string;
  name: string;
  role: Role;
  departmentId: string | null;
  status: string;
  createdAt: string;
}

interface DepartmentRow {
  id: string;
  name: string;
  code: string;
}

export function SettingsPage() {
  const { user, switchOrg } = useAuth();
  const isAdmin = user?.activeOrg?.role === 'admin';

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Role>('employee');
  const [inviteDept, setInviteDept] = useState('');
  const [lastInviteUrl, setLastInviteUrl] = useState<string | null>(null);

  const membersQ = useQuery({
    queryKey: ['org-members'],
    queryFn: () => api.get<MemberRow[]>('/org/members'),
  });

  const deptsQ = useQuery({
    queryKey: ['org-departments'],
    queryFn: () => api.get<DepartmentRow[]>('/org/departments'),
  });

  const inviteMut = useMutation({
    mutationFn: () =>
      api.post<{ acceptUrl: string }>('/org/invites', {
        email: inviteEmail.trim(),
        role: inviteRole,
        departmentId: inviteDept || null,
      }),
    onSuccess: (res) => {
      toast.success(`Invitation created for ${inviteEmail}`);
      setLastInviteUrl(res.acceptUrl);
      setInviteEmail('');
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to create invite');
    },
  });

  if (membersQ.isLoading || deptsQ.isLoading) return <LoadingState />;
  if (membersQ.isError) {
    return (
      <ErrorState
        message={membersQ.error instanceof Error ? membersQ.error.message : 'Failed to load workspace settings.'}
        onRetry={() => void membersQ.refetch()}
      />
    );
  }

  const depts = deptsQ.data ?? [];
  const members = membersQ.data ?? [];

  function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    inviteMut.mutate();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workspace Settings"
        description="Manage organization profile, multi-tenant switching, team members, and role-based invites."
        badge={<Badge variant="brand">{user?.activeOrg?.currency ?? 'INR'}</Badge>}
      />

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-[#4F46E5]" />
              Active Organization
            </CardTitle>
            <CardDescription>All database records are strictly isolated by `orgId` on the server.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3 rounded-lg border border-border bg-surface-muted/30 p-4 text-xs">
              <div>
                <div className="text-muted">Organization</div>
                <div className="mt-1 font-semibold text-foreground">{user?.activeOrg?.name}</div>
              </div>
              <div>
                <div className="text-muted">Slug</div>
                <div className="mt-1 font-mono text-foreground">{user?.activeOrg?.slug}</div>
              </div>
              <div>
                <div className="text-muted">Your Role</div>
                <div className="mt-1">
                  <Badge variant="brand">
                    {user?.activeOrg ? ROLE_LABELS[user.activeOrg.role] : '—'}
                  </Badge>
                </div>
              </div>
            </div>

            {user && user.memberships.length > 1 && (
              <div className="space-y-2">
                <Label>Switch organization</Label>
                <div className="flex flex-wrap gap-2">
                  {user.memberships.map((m) => (
                    <Button
                      key={m.id}
                      variant={m.id === user.activeOrg?.id ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => void switchOrg(m.id)}
                    >
                      {m.name} ({ROLE_LABELS[m.role]})
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="text-xs font-medium text-muted mb-2">Departments ({depts.length})</div>
              <div className="flex flex-wrap gap-2">
                {depts.map((d) => (
                  <Badge key={d.id} variant="outline">
                    <span className="font-mono">{d.code}</span> · {d.name}
                  </Badge>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MailPlus className="h-4 w-4 text-[#4F46E5]" />
              Invite Team Member
            </CardTitle>
            <CardDescription>
              {isAdmin ? 'Send an expiring invite link with a specific RBAC role.' : 'Admin role required to send invites.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleInvite} className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="invite-email">Email</Label>
                <Input
                  id="invite-email"
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="colleague@company.in"
                  disabled={!isAdmin}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="invite-role">Role</Label>
                <select
                  id="invite-role"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as Role)}
                  disabled={!isAdmin}
                  className="flex h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="invite-dept">Department (optional)</Label>
                <select
                  id="invite-dept"
                  value={inviteDept}
                  onChange={(e) => setInviteDept(e.target.value)}
                  disabled={!isAdmin}
                  className="flex h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
                >
                  <option value="">None</option>
                  {depts.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <Button type="submit" className="w-full" disabled={!isAdmin || inviteMut.isPending}>
                Create Invite Link
              </Button>
            </form>

            {lastInviteUrl && (
              <div className="mt-3 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/40 p-2.5 text-xs space-y-1.5">
                <div className="font-medium text-emerald-700 dark:text-emerald-300">Invite link ready</div>
                <div className="flex items-center gap-1.5">
                  <input readOnly value={lastInviteUrl} className="flex-1 bg-transparent font-mono text-[11px] truncate" />
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Copy invite link"
                    onClick={() => {
                      void navigator.clipboard.writeText(lastInviteUrl);
                      toast.success('Copied invite link');
                    }}
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#4F46E5]" />
            Workspace Members ({members.length})
          </CardTitle>
        </CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-y border-border bg-surface-muted/40 text-xs font-medium text-muted">
              <tr>
                <th className="px-4 py-3">Member</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Department</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Joined</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {members.map((m) => (
                <tr key={m.membershipId} className="hover:bg-surface-muted/30">
                  <td className="px-4 py-3">
                    <div className="text-xs font-medium text-foreground">{m.name}</div>
                    <div className="text-[11px] text-muted">{m.email}</div>
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant="brand">
                      <Shield className="h-3 w-3" />
                      {ROLE_LABELS[m.role] ?? m.role}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-xs text-muted">
                    {depts.find((d) => d.id === m.departmentId)?.name ?? '—'}
                  </td>
                  <td className="px-4 py-3">
                    <Badge status={m.status} />
                  </td>
                  <td className="px-4 py-3 text-right text-xs text-muted tabular-nums">
                    {formatDateIN(m.createdAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
