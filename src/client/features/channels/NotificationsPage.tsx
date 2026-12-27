import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Tabs from '@radix-ui/react-tabs';
import * as Switch from '@radix-ui/react-switch';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Bell,
  Bot,
  CheckCheck,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Info,
  KeyRound,
  Play,
  RefreshCw,
  Send,
  ShieldAlert,
} from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/app/AuthProvider';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/shared/DataStates';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn, formatRelativeTime } from '@/lib/utils';

interface NotificationItem {
  id: string;
  type: string;
  severity: 'info' | 'success' | 'warning' | 'error';
  title: string;
  message: string;
  link: string | null;
  entityType: string | null;
  entityId: string | null;
  readAt: string | null;
  createdAt: string;
}

interface NotificationsPayload {
  unreadCount: number;
  items: NotificationItem[];
}

interface TelegramStatus {
  botConfigured: boolean;
  webhookSecretConfigured?: boolean;
  isLinked: boolean;
  username: string | null;
  chatIdMasked: string | null;
  linkCode: string | null;
  linkCodeExpiresAt: string | null;
  notifyApprovals: boolean;
  notifyDeliveries: boolean;
  notifyAlerts: boolean;
}

interface LinkCodeResponse {
  linkCode: string;
  expiresAt: string;
  command: string;
}

interface CronRunRow {
  id: string;
  jobName: string;
  status: string;
  summary: Record<string, unknown>;
  startedAt: string;
  finishedAt: string;
}

interface CronSweepSummary {
  contractsExpiringNotified: number;
  inventoryReordersNotified: number;
  approvalsEscalatedNotified: number;
  disputesFollowUpNotified: number;
  rateLimitsCleaned: number;
  otpRowsCleaned: number;
  telegramMessagesSent: number;
  errors: string[];
}

function severityIcon(severity: NotificationItem['severity']) {
  switch (severity) {
    case 'success':
      return <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />;
    case 'warning':
      return <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" />;
    case 'error':
      return <ShieldAlert className="h-4 w-4 text-rose-600 dark:text-rose-400" />;
    default:
      return <Info className="h-4 w-4 text-[#4F46E5] dark:text-indigo-400" />;
  }
}

function severityBadgeVariant(severity: NotificationItem['severity']) {
  if (severity === 'success') return 'success' as const;
  if (severity === 'warning') return 'warning' as const;
  if (severity === 'error') return 'danger' as const;
  return 'brand' as const;
}

export function NotificationsPage() {
  const { user } = useAuth();
  const isAdmin = user?.activeOrg?.role === 'admin';
  const qc = useQueryClient();

  const [unreadOnly, setUnreadOnly] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const notificationsQuery = useQuery({
    queryKey: ['channels', 'notifications', unreadOnly],
    queryFn: () =>
      api.get<NotificationsPayload>(
        `/channels/notifications?limit=50${unreadOnly ? '&unreadOnly=true' : ''}`,
      ),
  });

  const telegramQuery = useQuery({
    queryKey: ['channels', 'telegram', 'status'],
    queryFn: () => api.get<TelegramStatus>('/channels/telegram/status'),
  });

  const cronRunsQuery = useQuery({
    queryKey: ['channels', 'cron', 'runs'],
    queryFn: () => api.get<CronRunRow[]>('/channels/cron/runs'),
    enabled: isAdmin,
  });

  const markReadMutation = useMutation({
    mutationFn: (id: string) => api.post(`/channels/notifications/${id}/read`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['channels', 'notifications'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to mark notification read');
    },
  });

  const markAllReadMutation = useMutation({
    mutationFn: () => api.post('/channels/notifications/read-all'),
    onSuccess: () => {
      toast.success('All notifications marked as read');
      void qc.invalidateQueries({ queryKey: ['channels', 'notifications'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to mark all as read');
    },
  });

  const generateCodeMutation = useMutation({
    mutationFn: () => api.post<LinkCodeResponse>('/channels/telegram/link-code'),
    onSuccess: () => {
      toast.success('Fresh Telegram link code generated (expires in 15 min)');
      void qc.invalidateQueries({ queryKey: ['channels', 'telegram', 'status'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to generate link code');
    },
  });

  const preferencesMutation = useMutation({
    mutationFn: (prefs: {
      notifyApprovals: boolean;
      notifyDeliveries: boolean;
      notifyAlerts: boolean;
    }) => api.put('/channels/telegram/preferences', prefs),
    onSuccess: () => {
      toast.success('Telegram preferences saved');
      void qc.invalidateQueries({ queryKey: ['channels', 'telegram', 'status'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to update preferences');
    },
  });

  const testAlertMutation = useMutation({
    mutationFn: () =>
      api.post<{ sent: boolean; provider: string }>('/channels/telegram/test'),
    onSuccess: (res) => {
      if (res.provider === 'console_dev') {
        toast.warning(
          'Telegram bot is not configured (local dev simulation only). Set TELEGRAM_BOT_TOKEN for live delivery.',
        );
      } else {
        toast.success('Test alert sent to your Telegram chat!');
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to send test alert');
    },
  });

  const runCronMutation = useMutation({
    mutationFn: () => api.post<CronSweepSummary>('/channels/cron/run-now'),
    onSuccess: (summary) => {
      toast.success(
        `Sweep complete: ${summary.contractsExpiringNotified} contract, ${summary.inventoryReordersNotified} reorder, ${summary.approvalsEscalatedNotified} escalation, ${summary.disputesFollowUpNotified} dispute alerts.`,
      );
      void qc.invalidateQueries({ queryKey: ['channels', 'cron', 'runs'] });
      void qc.invalidateQueries({ queryKey: ['channels', 'notifications'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to run scheduled sweep');
    },
  });

  function copyStartCommand(code: string) {
    const cmd = `/start ${code}`;
    void navigator.clipboard.writeText(cmd).then(() => {
      setCopiedCode(true);
      toast.success(`Copied "${cmd}"`);
      setTimeout(() => setCopiedCode(false), 2000);
    });
  }

  function handleTogglePref(
    key: 'notifyApprovals' | 'notifyDeliveries' | 'notifyAlerts',
    checked: boolean,
  ) {
    const current = telegramQuery.data;
    if (!current) return;
    preferencesMutation.mutate({
      notifyApprovals: key === 'notifyApprovals' ? checked : current.notifyApprovals,
      notifyDeliveries: key === 'notifyDeliveries' ? checked : current.notifyDeliveries,
      notifyAlerts: key === 'notifyAlerts' ? checked : current.notifyAlerts,
    });
  }

  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications & Telegram Bot"
        description="Review procurement alerts, link Telegram for instant approvals, and trigger scheduled maintenance sweeps."
        badge={
          unreadCount > 0 ? (
            <Badge variant="brand">{unreadCount} unread</Badge>
          ) : (
            <Badge variant="success">All caught up</Badge>
          )
        }
      />

      <DraggableKpiGrid
        storageKey="pf_kpi_notifications"
        maxColumns={3}
        rowAspect={0.5}
        items={[
          {
            id: 'ntf_unread',
            label: 'Unread Alerts',
            value: String(unreadCount),
            sublabel: unreadCount > 0 ? 'Needs review' : 'All caught up',
            tone: unreadCount > 0 ? 'warning' : 'success',
          },
          {
            id: 'ntf_total',
            label: 'Loaded Alerts',
            value: String(notificationsQuery.data?.items.length ?? 0),
            sublabel: 'Latest notification feed',
            tone: 'brand',
          },
          {
            id: 'ntf_tg',
            label: 'Telegram Bot',
            value: telegramQuery.data?.isLinked ? 'Linked' : 'Not linked',
            sublabel: telegramQuery.data?.isLinked ? 'Instant alerts active' : 'Optional channel',
            tone: telegramQuery.data?.isLinked ? 'success' : 'default',
          },
        ]}
      />

      <Tabs.Root defaultValue="feed" className="space-y-5">
        <Tabs.List
          aria-label="Notifications sections"
          className="inline-flex rounded-xl border border-border bg-surface p-1 gap-1"
        >
          <Tabs.Trigger
            value="feed"
            className="inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium text-muted transition-colors data-[state=active]:bg-[#4F46E5] data-[state=active]:text-white cursor-pointer"
          >
            <Bell className="h-3.5 w-3.5" />
            In-App Feed
            {unreadCount > 0 && (
              <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums">
                {unreadCount}
              </span>
            )}
          </Tabs.Trigger>
          <Tabs.Trigger
            value="telegram"
            className="inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium text-muted transition-colors data-[state=active]:bg-[#4F46E5] data-[state=active]:text-white cursor-pointer"
          >
            <Bot className="h-3.5 w-3.5" />
            Telegram Bot &amp; Sweeps
          </Tabs.Trigger>
        </Tabs.List>

        {/* Tab 1: In-App Notifications Feed */}
        <Tabs.Content value="feed" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-lg border border-border bg-surface p-0.5">
              <button
                type="button"
                onClick={() => setUnreadOnly(false)}
                className={cn(
                  'rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                  !unreadOnly ? 'bg-surface-muted text-foreground' : 'text-muted hover:text-foreground',
                )}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setUnreadOnly(true)}
                className={cn(
                  'rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                  unreadOnly ? 'bg-surface-muted text-foreground' : 'text-muted hover:text-foreground',
                )}
              >
                Unread ({unreadCount})
              </button>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void notificationsQuery.refetch()}
                disabled={notificationsQuery.isFetching}
              >
                <RefreshCw
                  className={cn('h-3.5 w-3.5', notificationsQuery.isFetching && 'animate-spin')}
                />
                Refresh
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={unreadCount === 0 || markAllReadMutation.isPending}
                onClick={() => markAllReadMutation.mutate()}
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all read
              </Button>
            </div>
          </div>

          {notificationsQuery.isLoading ? (
            <LoadingState rows={4} />
          ) : notificationsQuery.isError ? (
            <ErrorState
              message="Could not load notifications."
              onRetry={() => void notificationsQuery.refetch()}
            />
          ) : (notificationsQuery.data?.items.length ?? 0) === 0 ? (
            <EmptyState
              icon={<Bell className="h-5 w-5" />}
              title={unreadOnly ? 'No unread notifications' : 'No notifications yet'}
              description={
                unreadOnly
                  ? 'You have reviewed every alert in your workspace.'
                  : 'Approvals, contract expiry reminders, reorder alerts, and dispute follow-ups will appear here.'
              }
            />
          ) : (
            <div className="space-y-2.5">
              {notificationsQuery.data!.items.map((item) => {
                const isUnread = !item.readAt;
                return (
                  <Card
                    key={item.id}
                    className={cn(
                      'transition-colors',
                      isUnread && 'border-indigo-200 bg-indigo-50/30 dark:border-indigo-900/60 dark:bg-indigo-950/15',
                    )}
                  >
                    <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start sm:justify-between">
                      <div className="flex items-start gap-3">
                        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted">
                          {severityIcon(item.severity)}
                        </div>
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-foreground">
                              {item.title}
                            </span>
                            <Badge variant={severityBadgeVariant(item.severity)}>
                              {item.severity}
                            </Badge>
                            {isUnread && (
                              <span className="h-2 w-2 rounded-full bg-[#4F46E5]" aria-label="Unread" />
                            )}
                          </div>
                          <p className="text-xs leading-relaxed text-muted">{item.message}</p>
                          <div className="flex items-center gap-3 text-[11px] text-muted">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {formatRelativeTime(item.createdAt)}
                            </span>
                            <span className="capitalize">{item.type.replace(/_/g, ' ')}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {item.link && (
                          <Button variant="outline" size="sm" asChild>
                            <Link to={item.link}>
                              Open
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          </Button>
                        )}
                        {isUnread && (
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={markReadMutation.isPending}
                            onClick={() => markReadMutation.mutate(item.id)}
                          >
                            Mark read
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </Tabs.Content>

        {/* Tab 2: Telegram Bot Integration & Cron Sweeps */}
        <Tabs.Content value="telegram" className="space-y-5">
          {telegramQuery.isLoading ? (
            <LoadingState rows={3} />
          ) : telegramQuery.isError ? (
            <ErrorState
              message="Could not fetch Telegram integration status."
              onRetry={() => void telegramQuery.refetch()}
            />
          ) : (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {/* Connection & Link Code */}
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-2">
                    <CardTitle className="flex items-center gap-2">
                      <Bot className="h-4 w-4 text-[#4F46E5]" />
                      Telegram Account Link
                    </CardTitle>
                    <Badge variant={telegramQuery.data?.isLinked ? 'success' : 'warning'}>
                      {telegramQuery.data?.isLinked ? 'Connected' : 'Not linked'}
                    </Badge>
                  </div>
                  <CardDescription>
                    Receive alerts and approve or reject requests directly inside Telegram with
                    strict anti-self-approval protection.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {(!telegramQuery.data?.botConfigured ||
                    telegramQuery.data?.webhookSecretConfigured === false) && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
                      {!telegramQuery.data?.botConfigured ? (
                        <>
                          Telegram bot is not configured yet — set{' '}
                          <code className="font-mono">TELEGRAM_BOT_TOKEN</code> and{' '}
                          <code className="font-mono">TELEGRAM_WEBHOOK_SECRET</code> in worker
                          secrets to enable live Telegram delivery.
                        </>
                      ) : (
                        <>
                          Set <code className="font-mono">TELEGRAM_WEBHOOK_SECRET</code> in worker
                          secrets to enable secure Telegram webhook callbacks in production.
                        </>
                      )}
                    </div>
                  )}

                  {telegramQuery.data?.isLinked && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
                      Linked to{' '}
                      <strong>
                        {telegramQuery.data.username
                          ? `@${telegramQuery.data.username}`
                          : telegramQuery.data.chatIdMasked ?? 'your chat'}
                      </strong>
                      . Send <code className="font-mono">/pending</code> to your bot anytime.
                    </div>
                  )}

                  {telegramQuery.data?.linkCode ? (
                    <div className="space-y-2 rounded-xl border border-border bg-surface-muted/60 p-4">
                      <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                        Send this command to your ProcureFlow bot
                      </p>
                      <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2">
                        <code className="font-mono text-sm font-semibold text-foreground">
                          /start {telegramQuery.data.linkCode}
                        </code>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => copyStartCommand(telegramQuery.data!.linkCode!)}
                        >
                          {copiedCode ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {copiedCode ? 'Copied' : 'Copy'}
                        </Button>
                      </div>
                      {telegramQuery.data.linkCodeExpiresAt && (
                        <p className="text-[11px] text-muted">
                          Expires {formatRelativeTime(telegramQuery.data.linkCodeExpiresAt)} (
                          {new Date(telegramQuery.data.linkCodeExpiresAt).toLocaleTimeString('en-IN', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                          ).
                        </p>
                      )}
                    </div>
                  ) : null}

                  <div className="flex flex-wrap gap-2">
                    <Button
                      onClick={() => generateCodeMutation.mutate()}
                      disabled={generateCodeMutation.isPending}
                    >
                      <KeyRound className="h-4 w-4" />
                      {telegramQuery.data?.linkCode ? 'Regenerate Link Code' : 'Generate Link Code'}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!telegramQuery.data?.isLinked || testAlertMutation.isPending}
                      onClick={() => testAlertMutation.mutate()}
                    >
                      <Send className="h-4 w-4" />
                      {testAlertMutation.isPending ? 'Sending…' : 'Send Test Alert'}
                    </Button>
                  </div>
                </CardContent>
              </Card>

              {/* Notification Preferences */}
              <Card>
                <CardHeader>
                  <CardTitle>Alert Preferences</CardTitle>
                  <CardDescription>
                    Choose which procurement events should trigger a Telegram message.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {[
                    {
                      key: 'notifyApprovals' as const,
                      label: 'Approval requests & escalations',
                      desc: 'Inline Approve / Reject buttons with anti-self-approval checks.',
                      checked: telegramQuery.data?.notifyApprovals ?? true,
                    },
                    {
                      key: 'notifyDeliveries' as const,
                      label: 'Goods receipts & deliveries',
                      desc: 'Notifications when warehouse logs a GRN or partial shipment.',
                      checked: telegramQuery.data?.notifyDeliveries ?? true,
                    },
                    {
                      key: 'notifyAlerts' as const,
                      label: 'Contracts, stock & dispute alerts',
                      desc: '30-day contract expiry, reorder points, and overdue follow-ups.',
                      checked: telegramQuery.data?.notifyAlerts ?? true,
                    },
                  ].map((pref) => (
                    <div
                      key={pref.key}
                      className="flex items-center justify-between gap-4 rounded-xl border border-border p-3.5"
                    >
                      <div>
                        <p className="text-sm font-medium text-foreground">{pref.label}</p>
                        <p className="text-xs text-muted">{pref.desc}</p>
                      </div>
                      <Switch.Root
                        checked={pref.checked}
                        disabled={preferencesMutation.isPending}
                        onCheckedChange={(checked) => handleTogglePref(pref.key, checked)}
                        className="relative h-6 w-11 shrink-0 rounded-full bg-slate-300 transition-colors data-[state=checked]:bg-[#4F46E5] dark:bg-slate-700 cursor-pointer"
                      >
                        <Switch.Thumb className="block h-5 w-5 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[22px]" />
                      </Switch.Root>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          )}

          {/* Admin-only Cron Sweeps Section */}
          {isAdmin && (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <CardTitle className="flex items-center gap-2">
                      <Clock className="h-4 w-4 text-[#4F46E5]" />
                      Scheduled Maintenance Sweeps (Admin)
                    </CardTitle>
                    <CardDescription>
                      Automated checks for expiring contracts, low stock, stalled approvals, overdue
                      disputes, and expired rate-limit/OTP rows.
                    </CardDescription>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => runCronMutation.mutate()}
                    disabled={runCronMutation.isPending}
                  >
                    <Play className="h-3.5 w-3.5" />
                    {runCronMutation.isPending ? 'Running sweep…' : 'Run Sweep Now'}
                  </Button>
                </div>
              </CardHeader>
              <CardContent>
                {cronRunsQuery.isLoading ? (
                  <LoadingState rows={3} />
                ) : cronRunsQuery.isError ? (
                  <ErrorState
                    message="Could not load sweep run history."
                    onRetry={() => void cronRunsQuery.refetch()}
                  />
                ) : (cronRunsQuery.data?.length ?? 0) === 0 ? (
                  <p className="py-6 text-center text-xs text-muted">
                    No sweep runs recorded yet. Click “Run Sweep Now” to execute your first check.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-border text-muted">
                          <th className="py-2 pr-4 font-medium">Job</th>
                          <th className="py-2 pr-4 font-medium">Status</th>
                          <th className="py-2 pr-4 font-medium">Summary</th>
                          <th className="py-2 font-medium text-right">Started</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {cronRunsQuery.data!.map((run) => (
                          <tr key={run.id}>
                            <td className="py-2.5 pr-4 font-medium text-foreground">
                              {run.jobName}
                            </td>
                            <td className="py-2.5 pr-4">
                              <Badge variant={run.status === 'success' ? 'success' : 'danger'}>
                                {run.status}
                              </Badge>
                            </td>
                            <td className="py-2.5 pr-4 font-mono text-[11px] text-muted">
                              {Object.entries(run.summary)
                                .filter(([, v]) => typeof v === 'number')
                                .map(([k, v]) => `${k}: ${String(v)}`)
                                .join(' · ') || 'OK'}
                            </td>
                            <td className="py-2.5 text-right text-muted whitespace-nowrap">
                              {formatRelativeTime(run.startedAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
