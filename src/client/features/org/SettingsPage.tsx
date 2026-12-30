import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Building2,
  Check,
  Copy,
  Mail,
  MailPlus,
  Palette,
  Pencil,
  Plus,
  Shield,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { ROLES, ROLE_LABELS, type Role } from '@shared/constants.ts';
import { api } from '@/lib/api';
import { useAuth } from '@/app/AuthProvider';
import { useTheme, type Theme } from '@/app/ThemeProvider';
import { PageHeader, LoadingState, EmptyState, ErrorState } from '@/components/shared/DataStates';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import { CorbelPalettePicker, CorbelSegmented } from '@/components/corbel/CorbelPrimitives';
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
  vendorId: string | null;
  status: string;
  createdAt: string;
}

interface DepartmentRow {
  id: string;
  name: string;
  code: string;
}

interface InviteRow {
  id: string;
  email: string;
  role: Role;
  departmentId: string | null;
  vendorId: string | null;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
}

interface InviteCreateResponse {
  id: string;
  email: string;
  role: Role;
  expiresAt: string;
  acceptUrl: string;
  inviteKey?: string;
  emailSent: boolean;
  emailWarning?: string;
}

const INTERNAL_ROLES = ROLES.filter((r) => r !== 'vendor');
const NON_ADMIN_INTERNAL_ROLES = ROLES.filter((r) => r !== 'vendor' && r !== 'admin');

export function SettingsPage() {
  const { user, switchOrg } = useAuth();
  const { theme, setTheme, palette, setPalette } = useTheme();
  const qc = useQueryClient();
  const isAdmin = user?.activeOrg?.role === 'admin';
  const canManageAdmins = Boolean(user?.canManageAdmins);
  const assignableRoles = canManageAdmins ? INTERNAL_ROLES : NON_ADMIN_INTERNAL_ROLES;

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<Role>('employee');
  const [inviteDept, setInviteDept] = useState('');
  const [lastInvite, setLastInvite] = useState<InviteCreateResponse | null>(null);

  const [newDeptName, setNewDeptName] = useState('');
  const [newDeptCode, setNewDeptCode] = useState('');
  const [editingDeptId, setEditingDeptId] = useState<string | null>(null);
  const [editDeptName, setEditDeptName] = useState('');
  const [editDeptCode, setEditDeptCode] = useState('');

  const membersQ = useQuery({
    queryKey: ['org-members'],
    queryFn: () => api.get<MemberRow[]>('/org/members'),
  });

  const deptsQ = useQuery({
    queryKey: ['org-departments'],
    queryFn: () => api.get<DepartmentRow[]>('/org/departments'),
  });

  const invitesQ = useQuery({
    queryKey: ['org-invites'],
    queryFn: () => api.get<InviteRow[]>('/org/invites'),
    enabled: isAdmin,
  });

  const invalidateDepts = () => {
    void qc.invalidateQueries({ queryKey: ['org-departments'] });
    void qc.invalidateQueries({ queryKey: ['org', 'departments'] });
  };

  const createDeptMut = useMutation({
    mutationFn: () =>
      api.post<DepartmentRow>('/org/departments', {
        name: newDeptName.trim(),
        code: newDeptCode.trim().toUpperCase(),
      }),
    onSuccess: (dept) => {
      toast.success(`Department "${dept.name}" created`);
      setNewDeptName('');
      setNewDeptCode('');
      invalidateDepts();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to create department');
    },
  });

  const updateDeptMut = useMutation({
    mutationFn: ({ id, name, code }: { id: string; name: string; code: string }) =>
      api.patch<DepartmentRow>(`/org/departments/${id}`, {
        name: name.trim(),
        code: code.trim().toUpperCase(),
      }),
    onSuccess: () => {
      toast.success('Department updated');
      setEditingDeptId(null);
      invalidateDepts();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to update department');
    },
  });

  const deleteDeptMut = useMutation({
    mutationFn: (id: string) => api.delete(`/org/departments/${id}`),
    onSuccess: () => {
      toast.success('Department deleted');
      invalidateDepts();
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to delete department');
    },
  });

  const updateMemberMut = useMutation({
    mutationFn: ({
      membershipId,
      role,
      departmentId,
    }: {
      membershipId: string;
      role?: Role;
      departmentId?: string | null;
    }) => api.patch(`/org/members/${membershipId}`, { role, departmentId }),
    onSuccess: () => {
      toast.success('Member updated');
      void qc.invalidateQueries({ queryKey: ['org-members'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to update member');
    },
  });

  const removeMemberMut = useMutation({
    mutationFn: (membershipId: string) => api.delete(`/org/members/${membershipId}`),
    onSuccess: () => {
      toast.success('Member removed from organization');
      void qc.invalidateQueries({ queryKey: ['org-members'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to remove member');
    },
  });

  const inviteMut = useMutation({
    mutationFn: () =>
      api.post<InviteCreateResponse>('/org/invites', {
        email: inviteEmail.trim(),
        role: inviteRole,
        departmentId: inviteDept || null,
      }),
    onSuccess: (res) => {
      if (res.emailSent) {
        toast.success(`Invitation emailed to ${res.email}`);
      } else {
        toast.warning(res.emailWarning ?? 'Invite created — email was not sent, copy the link manually.');
      }
      setLastInvite(res);
      setInviteEmail('');
      void qc.invalidateQueries({ queryKey: ['org-invites'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to create invite');
    },
  });

  const revokeInviteMut = useMutation({
    mutationFn: (id: string) => api.delete(`/org/invites/${id}`),
    onSuccess: () => {
      toast.success('Invitation revoked');
      void qc.invalidateQueries({ queryKey: ['org-invites'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to revoke invite');
    },
  });

  const resendInviteMut = useMutation({
    mutationFn: (id: string) => api.post<InviteCreateResponse>(`/org/invites/${id}/resend`, {}),
    onSuccess: (res) => {
      if (res.emailSent) {
        toast.success(`Invitation re-emailed to ${res.email}`);
      } else {
        toast.warning(res.emailWarning ?? 'Email was not sent — copy the invite link or key below.');
      }
      setLastInvite(res);
      void qc.invalidateQueries({ queryKey: ['org-invites'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to resend invite');
    },
  });

  if (membersQ.isLoading || deptsQ.isLoading) return <LoadingState />;
  if (membersQ.isError) {
    return (
      <ErrorState
        message={
          membersQ.error instanceof Error
            ? membersQ.error.message
            : 'Failed to load workspace settings.'
        }
        onRetry={() => void membersQ.refetch()}
      />
    );
  }

  const depts = deptsQ.data ?? [];
  const members = membersQ.data ?? [];
  const invites = invitesQ.data ?? [];
  const activeAdminCount = members.filter((m) => m.role === 'admin' && m.status === 'active').length;

  function handleInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    inviteMut.mutate();
  }

  function handleCreateDept(e: React.FormEvent) {
    e.preventDefault();
    if (!newDeptName.trim() || !newDeptCode.trim()) return;
    createDeptMut.mutate();
  }

  function startEditDept(d: DepartmentRow) {
    setEditingDeptId(d.id);
    setEditDeptName(d.name);
    setEditDeptCode(d.code);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Workspace Settings"
        description="Manage organization profile, departments, multi-tenant switching, team members, and role-based invites."
        badge={<Badge variant="brand">{user?.activeOrg?.currency ?? 'INR'}</Badge>}
      />

      <DraggableKpiGrid
        storageKey="pf_kpi_settings"
        rowAspect={0.55}
        items={[
          {
            id: 'set_members',
            label: 'Team Members',
            value: String(members.length),
            sublabel: `${members.filter((m) => m.status === 'active').length} active accounts`,
            tone: 'brand',
          },
          {
            id: 'set_admins',
            label: 'Active Admins',
            value: String(activeAdminCount),
            sublabel: 'Workspace administrators',
            tone: 'success',
          },
          {
            id: 'set_invites',
            label: 'Pending Invites',
            value: String(invites.length),
            sublabel: 'Awaiting acceptance',
            tone: invites.length > 0 ? 'warning' : 'default',
          },
          {
            id: 'set_orgs',
            label: 'Organizations',
            value: String(user?.memberships.length ?? 0),
            sublabel: `Active: ${user?.activeOrg?.name ?? '—'}`,
          },
        ]}
      />

      <Card className="cb-pane">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-[var(--cb-primary)]" />
            Appearance
          </CardTitle>
          <CardDescription>
            Choose your light or dark theme and Corbel dashboard color palette. Changes apply immediately on this device.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium text-foreground">Theme</div>
              <div className="text-xs text-muted">
                Dark mode switches to Corbel&apos;s ambient dark palette and frosted glass surfaces.
              </div>
            </div>
            <CorbelSegmented<Theme>
              label="Theme"
              items={[
                { id: 'light', label: 'Light' },
                { id: 'dark', label: 'Dark' },
              ]}
              value={theme}
              onChange={setTheme}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <div>
              <div className="text-sm font-medium text-foreground">Color Palette</div>
              <div className="text-xs text-muted">
                Mono by default. Status colors stay clear in every palette.
              </div>
            </div>
            <CorbelPalettePicker value={palette} onChange={setPalette} />
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-[#4F46E5]" />
              Active Organization &amp; Departments
            </CardTitle>
            <CardDescription>
              All database records are strictly isolated by `orgId` on the server.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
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

            <div className="space-y-3">
              <div className="text-xs font-medium text-muted">Departments ({depts.length})</div>

              {depts.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted">
                  No departments created yet.{isAdmin ? ' Add your first department below.' : ''}
                </div>
              ) : (
                <div className="divide-y divide-border rounded-lg border border-border">
                  {depts.map((d) => {
                    const isEditing = editingDeptId === d.id;
                    return (
                      <div
                        key={d.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                      >
                        {isEditing ? (
                          <div className="flex flex-1 flex-wrap items-center gap-2">
                            <Input
                              value={editDeptCode}
                              onChange={(e) => setEditDeptCode(e.target.value.toUpperCase())}
                              placeholder="CODE"
                              className="h-8 w-24 font-mono text-xs"
                            />
                            <Input
                              value={editDeptName}
                              onChange={(e) => setEditDeptName(e.target.value)}
                              placeholder="Department name"
                              className="h-8 flex-1 min-w-[140px] text-xs"
                            />
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label="Save department"
                              disabled={updateDeptMut.isPending}
                              onClick={() =>
                                updateDeptMut.mutate({
                                  id: d.id,
                                  name: editDeptName,
                                  code: editDeptCode,
                                })
                              }
                            >
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            </Button>
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              aria-label="Cancel edit"
                              onClick={() => setEditingDeptId(null)}
                            >
                              <X className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-center gap-2">
                              <Badge variant="outline" className="font-mono text-[10px]">
                                {d.code}
                              </Badge>
                              <span className="font-medium text-foreground">{d.name}</span>
                            </div>
                            {isAdmin && (
                              <div className="flex items-center gap-1">
                                <Button
                                  size="icon-sm"
                                  variant="ghost"
                                  aria-label={`Edit ${d.name}`}
                                  onClick={() => startEditDept(d)}
                                >
                                  <Pencil className="h-3.5 w-3.5 text-muted" />
                                </Button>
                                <Button
                                  size="icon-sm"
                                  variant="ghost"
                                  aria-label={`Delete ${d.name}`}
                                  disabled={deleteDeptMut.isPending}
                                  onClick={() => deleteDeptMut.mutate(d.id)}
                                >
                                  <Trash2 className="h-3.5 w-3.5 text-muted hover:text-rose-600" />
                                </Button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {isAdmin && (
                <form onSubmit={handleCreateDept} className="flex flex-wrap items-end gap-2 pt-1">
                  <div className="space-y-1 flex-1 min-w-[160px]">
                    <Label htmlFor="new-dept-name" className="text-[11px]">
                      New department name
                    </Label>
                    <Input
                      id="new-dept-name"
                      value={newDeptName}
                      onChange={(e) => setNewDeptName(e.target.value)}
                      placeholder="e.g. Engineering"
                      className="h-9"
                      required
                    />
                  </div>
                  <div className="space-y-1 w-28">
                    <Label htmlFor="new-dept-code" className="text-[11px]">
                      Code
                    </Label>
                    <Input
                      id="new-dept-code"
                      value={newDeptCode}
                      onChange={(e) => setNewDeptCode(e.target.value.toUpperCase())}
                      placeholder="ENG"
                      className="h-9 font-mono"
                      required
                    />
                  </div>
                  <Button type="submit" size="sm" className="h-9" disabled={createDeptMut.isPending}>
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </Button>
                </form>
              )}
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
              {isAdmin
                ? 'Send an expiring invite link with a specific RBAC role. For external vendor portal access, invite from Vendors.'
                : 'Admin role required to send invites.'}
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
                  {assignableRoles.map((r) => (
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

            {lastInvite && (
              <div
                className={`mt-3 rounded-lg border p-2.5 text-xs space-y-1.5 ${
                  lastInvite.emailSent
                    ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/40'
                    : 'border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/40'
                }`}
              >
                <div
                  className={`font-medium flex items-center gap-1.5 ${
                    lastInvite.emailSent
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : 'text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {lastInvite.emailSent ? (
                    <>
                      <Mail className="h-3.5 w-3.5" />
                      Invite emailed to {lastInvite.email}
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Email not sent — share link manually
                    </>
                  )}
                </div>
                {lastInvite.emailSent && (
                  <p className="text-[11px] text-emerald-700/90 dark:text-emerald-300/90">
                    If it does not appear in Inbox within a minute, ask them to check Spam or Promotions.
                  </p>
                )}
                {lastInvite.emailWarning && (
                  <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90">
                    {lastInvite.emailWarning}
                  </p>
                )}
                <div className="space-y-1">
                  <div className="text-[10px] font-medium uppercase tracking-wide text-muted">
                    Invite Link
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      readOnly
                      value={lastInvite.acceptUrl}
                      className="flex-1 bg-transparent font-mono text-[11px] truncate"
                    />
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label="Copy invite link"
                      onClick={() => {
                        void navigator.clipboard.writeText(lastInvite.acceptUrl);
                        toast.success('Copied invite link');
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
                {lastInvite.inviteKey && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-muted">
                      Invite Key
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        readOnly
                        value={lastInvite.inviteKey}
                        className="flex-1 bg-transparent font-mono text-[11px] truncate"
                      />
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label="Copy invite key"
                        onClick={() => {
                          void navigator.clipboard.writeText(lastInvite.inviteKey ?? '');
                          toast.success('Copied invite key');
                        }}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Pending Invites (Admin only) */}
      {isAdmin && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-[#4F46E5]" />
              Pending Invites ({invites.length})
            </CardTitle>
            <CardDescription>Unaccepted invitations waiting to be claimed.</CardDescription>
          </CardHeader>
          <CardContent>
            {invitesQ.isLoading ? (
              <LoadingState rows={2} />
            ) : invitesQ.isError ? (
              <ErrorState
                message="Could not load pending invites."
                onRetry={() => void invitesQ.refetch()}
              />
            ) : invites.length === 0 ? (
              <EmptyState
                icon={<Mail className="h-5 w-5" />}
                title="No pending invites"
                description="Invitations you send will appear here until accepted or revoked."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-y border-border bg-surface-muted/40 text-xs font-medium text-muted">
                    <tr>
                      <th className="px-4 py-2.5">Email</th>
                      <th className="px-4 py-2.5">Role</th>
                      <th className="px-4 py-2.5">Expires</th>
                      <th className="px-4 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {invites.map((inv) => {
                      const isExpired = inv.expiresAt < new Date().toISOString();
                      return (
                        <tr key={inv.id} className="hover:bg-surface-muted/30">
                          <td className="px-4 py-2.5 text-xs font-medium text-foreground">
                            {inv.email}
                          </td>
                          <td className="px-4 py-2.5">
                            <Badge variant="outline">{ROLE_LABELS[inv.role] ?? inv.role}</Badge>
                          </td>
                          <td className="px-4 py-2.5 text-xs text-muted tabular-nums">
                            {isExpired ? (
                              <Badge variant="danger">Expired</Badge>
                            ) : (
                              formatDateIN(inv.expiresAt)
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right space-x-1 whitespace-nowrap">
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={
                                resendInviteMut.isPending ||
                                (inv.role === 'admin' && !canManageAdmins)
                              }
                              title={
                                inv.role === 'admin' && !canManageAdmins
                                  ? 'Only the designated administrator can resend an admin invite'
                                  : 'Rotate invite key and re-send email'
                              }
                              onClick={() => resendInviteMut.mutate(inv.id)}
                            >
                              Resend
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={
                                revokeInviteMut.isPending ||
                                (inv.role === 'admin' && !canManageAdmins)
                              }
                              title={
                                inv.role === 'admin' && !canManageAdmins
                                  ? 'Only the designated administrator can revoke an admin invite'
                                  : undefined
                              }
                              onClick={() => revokeInviteMut.mutate(inv.id)}
                              className="text-rose-600 hover:text-rose-700"
                            >
                              Revoke
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Workspace Members */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#4F46E5]" />
            Workspace Members ({members.length})
          </CardTitle>
        </CardHeader>
        {members.length === 0 ? (
          <CardContent>
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="No members yet"
              description="Invite teammates above to collaborate in this workspace."
            />
          </CardContent>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-y border-border bg-surface-muted/40 text-xs font-medium text-muted">
                <tr>
                  <th className="px-4 py-3">Member</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Joined</th>
                  {isAdmin && <th className="px-4 py-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {members.map((m) => {
                  const isLastAdmin =
                    m.role === 'admin' && m.status === 'active' && activeAdminCount <= 1;
                  const isVendor = m.role === 'vendor';
                  return (
                    <tr key={m.membershipId} className="hover:bg-surface-muted/30">
                      <td className="px-4 py-3">
                        <div className="text-xs font-medium text-foreground">{m.name}</div>
                        <div className="text-[11px] text-muted">{m.email}</div>
                      </td>
                      <td className="px-4 py-3">
                        {isAdmin && !isVendor && !isLastAdmin && (canManageAdmins || m.role !== 'admin') ? (
                          <select
                            aria-label={`Role for ${m.name}`}
                            value={m.role}
                            disabled={updateMemberMut.isPending}
                            title="Change role"
                            onChange={(e) =>
                              updateMemberMut.mutate({
                                membershipId: m.membershipId,
                                role: e.target.value as Role,
                              })
                            }
                            className="h-8 rounded-md border border-border bg-surface px-2 text-xs text-foreground disabled:opacity-60"
                          >
                            {assignableRoles.map((r) => (
                              <option key={r} value={r}>
                                {ROLE_LABELS[r]}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <Badge variant={isVendor ? 'warning' : 'brand'}>
                            <Shield className="h-3 w-3" />
                            {ROLE_LABELS[m.role] ?? m.role}
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted">
                        {isAdmin && !isVendor ? (
                          <select
                            aria-label={`Department for ${m.name}`}
                            value={m.departmentId ?? ''}
                            disabled={updateMemberMut.isPending}
                            onChange={(e) =>
                              updateMemberMut.mutate({
                                membershipId: m.membershipId,
                                departmentId: e.target.value || null,
                              })
                            }
                            className="h-8 rounded-md border border-border bg-surface px-2 text-xs text-foreground"
                          >
                            <option value="">None</option>
                            {depts.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          depts.find((d) => d.id === m.departmentId)?.name ?? '—'
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge status={m.status} />
                      </td>
                      <td className="px-4 py-3 text-right text-xs text-muted tabular-nums">
                        {formatDateIN(m.createdAt)}
                      </td>
                      {isAdmin && (
                        <td className="px-4 py-3 text-right">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Remove ${m.name}`}
                            disabled={
                              removeMemberMut.isPending ||
                              isLastAdmin ||
                              (m.role === 'admin' && !canManageAdmins)
                            }
                            title={
                              isLastAdmin
                                ? 'Cannot remove the last active admin'
                                : m.role === 'admin' && !canManageAdmins
                                  ? 'Only the designated administrator can remove an admin'
                                  : 'Remove member'
                            }
                            onClick={() => removeMemberMut.mutate(m.membershipId)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-muted hover:text-rose-600" />
                          </Button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
