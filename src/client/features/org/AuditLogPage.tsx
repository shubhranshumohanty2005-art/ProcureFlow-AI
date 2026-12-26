import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { History, Search, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { PageHeader, LoadingState, EmptyState, ErrorState } from '@/components/shared/DataStates';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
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

const ENTITY_FILTERS = [
  { label: 'All', value: '' },
  { label: 'Requests', value: 'purchase_request' },
  { label: 'Invoices', value: 'invoice' },
  { label: 'Orders', value: 'purchase_order' },
  { label: 'Vendors', value: 'vendor' },
  { label: 'Receipts', value: 'goods_receipt' },
  { label: 'Disputes', value: 'dispute' },
  { label: 'Contracts', value: 'contract' },
];

export function AuditLogPage() {
  const [entityType, setEntityType] = useState('');
  const [search, setSearch] = useState('');

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['audit-logs', entityType],
    queryFn: () =>
      api.get<AuditRow[]>(
        `/org/audit-logs${entityType ? `?entityType=${encodeURIComponent(entityType)}` : ''}`,
      ),
  });

  if (isLoading) return <LoadingState />;
  if (isError) {
    return (
      <ErrorState
        message={error instanceof Error ? error.message : 'Unable to load audit log (requires Admin, Finance, or Manager role).'}
        onRetry={() => void refetch()}
      />
    );
  }

  const rows = (data ?? []).filter((r) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      r.summary.toLowerCase().includes(q) ||
      r.actorName.toLowerCase().includes(q) ||
      r.action.toLowerCase().includes(q) ||
      r.entityId.toLowerCase().includes(q)
    );
  });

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

      <Card>
        <CardContent className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-1.5">
            {ENTITY_FILTERS.map((f) => (
              <button
                key={f.value || 'all'}
                onClick={() => setEntityType(f.value)}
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
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search actor, action, or ID…"
              className="pl-9"
            />
          </div>
        </CardContent>
      </Card>

      {rows.length === 0 ? (
        <EmptyState
          icon={<History className="h-5 w-5" />}
          title="No audit events match your filter"
          description="Try clearing the search query or selecting a different entity filter."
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
        </Card>
      )}
    </div>
  );
}
