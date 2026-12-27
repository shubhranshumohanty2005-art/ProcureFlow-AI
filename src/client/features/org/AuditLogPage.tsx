import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, History, Search, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { PageHeader, LoadingState, EmptyState, ErrorState } from '@/components/shared/DataStates';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatRelativeTime } from '@/lib/utils';

interface AuditRow {
  id: string;
  actorId: string;
  actorName: string;
  actorRole: string;
  entityType: string;
  entityId: string;
  action: string;
  fromStatus: string | null;
  toStatus: string | null;
  summary: string;
  createdAt: string;
}

const PAGE_SIZE = 25;

const ENTITY_FILTERS = [
  { label: 'All', value: '' },
  { label: 'Requests', value: 'purchase_request' },
  { label: 'Invoices', value: 'invoice' },
  { label: 'Orders', value: 'purchase_order' },
  { label: 'Vendors', value: 'vendor' },
  { label: 'Receipts', value: 'goods_receipt' },
  { label: 'Disputes', value: 'dispute' },
  { label: 'Contracts', value: 'contract' },
  { label: 'Departments', value: 'department' },
  { label: 'Members', value: 'membership' },
  { label: 'Invites', value: 'invite' },
];

export function AuditLogPage() {
  const [entityType, setEntityType] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);

  const queryParams = new URLSearchParams();
  queryParams.set('limit', String(PAGE_SIZE + 1));
  queryParams.set('offset', String(page * PAGE_SIZE));
  if (entityType) queryParams.set('entityType', entityType);
  if (search.trim()) queryParams.set('search', search.trim());

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['audit-logs', entityType, search.trim(), page],
    queryFn: () => api.get<AuditRow[]>(`/org/audit-logs?${queryParams.toString()}`),
  });

  if (isLoading) return <LoadingState />;
  if (isError) {
    return (
      <ErrorState
        message={
          error instanceof Error
            ? error.message
            : 'Unable to load audit log (requires Admin, Finance, or Manager role).'
        }
        onRetry={() => void refetch()}
      />
    );
  }

  const fetched = data ?? [];
  const hasMore = fetched.length > PAGE_SIZE;
  const rows = hasMore ? fetched.slice(0, PAGE_SIZE) : fetched;
  const hasActiveFilter = Boolean(entityType || search.trim());

  return (
    <div className="space-y-6">
      <PageHeader
        title="Audit Log"
        description="Immutable server-recorded history of state transitions, approvals, overrides, and financial actions."
        badge={
          <Badge variant="brand">
            <ShieldCheck className="h-3 w-3" />
            Append-Only
          </Badge>
        }
      />

      <DraggableKpiGrid
        storageKey="pf_kpi_audit"
        maxColumns={3}
        rowAspect={0.5}
        items={[
          {
            id: 'aud_rows',
            label: 'Entries on Page',
            value: String(rows.length),
            sublabel: hasMore ? 'More records available' : 'End of matching log',
            tone: 'brand',
          },
          {
            id: 'aud_filter',
            label: 'Active Filter',
            value: entityType || 'All',
            sublabel: search.trim() ? `Search: "${search.trim()}"` : 'Showing all events',
          },
          {
            id: 'aud_mode',
            label: 'Integrity Mode',
            value: 'Append-Only',
            sublabel: 'Server-recorded history',
            tone: 'success',
          },
        ]}
      />

      <Card>
        <CardContent className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {ENTITY_FILTERS.map((f) => (
              <button
                key={f.value || 'all'}
                type="button"
                onClick={() => {
                  setEntityType(f.value);
                  setPage(0);
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  entityType === f.value
                    ? 'bg-[#4F46E5] text-white'
                    : 'bg-surface-muted text-muted hover:text-foreground'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Search actor, action, or ID…"
              className="pl-9"
            />
          </div>
        </CardContent>
      </Card>

      {rows.length === 0 ? (
        <EmptyState
          icon={<History className="h-5 w-5" />}
          title={hasActiveFilter ? 'No audit events match your filter' : 'No audit events recorded yet'}
          description={
            hasActiveFilter
              ? 'Try clearing the search query or selecting a different entity filter.'
              : 'Actions like approvals, invites, department changes, and invoice reviews will appear here.'
          }
        />
      ) : (
        <Card>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-surface-muted/40 text-xs font-medium text-muted">
                <tr>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Summary</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Transition</th>
                  <th className="px-4 py-3 text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((row) => (
                  <tr key={row.id} className="hover:bg-surface-muted/30 transition-colors">
                    <td className="px-4 py-3 font-mono text-xs text-foreground whitespace-nowrap">
                      {row.action}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-xs font-medium text-foreground">{row.summary}</div>
                      <div className="text-[11px] text-muted font-mono">
                        {row.entityType} · {row.entityId}
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="text-xs font-medium text-foreground">{row.actorName}</div>
                      <Badge variant="outline" className="mt-0.5 text-[10px]">
                        {row.actorRole}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {row.fromStatus || row.toStatus ? (
                        <div className="flex items-center gap-1.5 text-[11px]">
                          {row.fromStatus && <Badge status={row.fromStatus} />}
                          <span className="text-muted">→</span>
                          {row.toStatus && <Badge status={row.toStatus} />}
                        </div>
                      ) : (
                        <span className="text-xs text-muted">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-muted whitespace-nowrap tabular-nums">
                      {formatRelativeTime(row.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted">
            <span className="tabular-nums">
              Page {page + 1} · Showing {rows.length} {rows.length === 1 ? 'event' : 'events'}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={page === 0 || isFetching}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!hasMore || isFetching}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
