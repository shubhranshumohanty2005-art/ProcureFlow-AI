import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  PackagePlus,
  Search,
  Sparkles,
  Warehouse,
} from 'lucide-react';
import { api, ApiClientError } from '@/lib/api';
import { formatINR } from '@shared/money.ts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { EmptyState, ErrorState, KpiCard, LoadingState, PageHeader } from '@/components/shared/DataStates';

interface InventoryRow {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  currentStock: number;
  reorderPoint: number;
  reorderQty: number;
  unitCostPaise: number;
  departmentId: string | null;
  departmentName: string | null;
  warehouseLocation: string | null;
  preferredVendorId: string | null;
  preferredVendorName: string | null;
  spareStockFlag: boolean;
  needsReorder: boolean;
  stockPct: number;
  reorderEstimatePaise: number;
  hasSpareStockAcrossDepts: boolean;
  spareAlternatives: {
    id: string;
    sku: string;
    name: string;
    departmentName: string;
    spareQty: number;
  }[];
  openReorderPr: { prId: string; prNumber: string; prStatus: string } | null;
}

export function InventoryPage() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);

  const inventoryQuery = useQuery({
    queryKey: ['operations', 'inventory'],
    queryFn: () => api.get<InventoryRow[]>('/operations/inventory'),
  });

  const reorderMutation = useMutation({
    mutationFn: (itemId: string) =>
      api.post<{ prNumber: string; estimatedTotalPaise: number }>(
        `/operations/inventory/${itemId}/create-reorder-pr`,
      ),
    onSuccess: (data) => {
      toast.success(
        `Draft reorder PR ${data.prNumber} created (${formatINR(data.estimatedTotalPaise, { decimals: false })})`,
      );
      void qc.invalidateQueries({ queryKey: ['operations', 'inventory'] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to create reorder PR');
    },
  });

  const rows = useMemo(() => {
    const list = inventoryQuery.data ?? [];
    return list.filter((it) => {
      if (lowStockOnly && !it.needsReorder) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          it.name.toLowerCase().includes(q) ||
          it.sku.toLowerCase().includes(q) ||
          it.category.toLowerCase().includes(q) ||
          (it.departmentName ?? '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [inventoryQuery.data, lowStockOnly, search]);

  const kpis = useMemo(() => {
    const all = inventoryQuery.data ?? [];
    const lowStock = all.filter((i) => i.needsReorder);
    const spareCount = all.filter((i) => i.spareStockFlag).length;
    const totalReorderValue = lowStock.reduce((s, i) => s + i.reorderEstimatePaise, 0);
    return {
      totalSkus: all.length,
      lowStockCount: lowStock.length,
      spareCount,
      totalReorderValue,
    };
  }, [inventoryQuery.data]);

  if (inventoryQuery.isLoading) return <LoadingState />;
  if (inventoryQuery.isError) {
    return (
      <ErrorState
        message={inventoryQuery.error instanceof Error ? inventoryQuery.error.message : 'Failed to load inventory'}
        onRetry={() => void inventoryQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory & Reorder Alerts"
        description="Monitor stock thresholds, spot spare stock across departments, and generate draft reorder PRs in one click."
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Tracked SKUs"
          value={String(kpis.totalSkus)}
          sublabel="Across all warehouses"
          icon={<Boxes className="h-4 w-4" />}
          tone="brand"
        />
        <KpiCard
          label="Below Reorder Point"
          value={String(kpis.lowStockCount)}
          sublabel="Action required"
          icon={<AlertTriangle className="h-4 w-4 text-rose-600" />}
          tone={kpis.lowStockCount > 0 ? 'danger' : 'success'}
        />
        <KpiCard
          label="Spare Stock Available"
          value={String(kpis.spareCount)}
          sublabel="Redistributable surplus"
          icon={<Sparkles className="h-4 w-4 text-emerald-600" />}
          tone="success"
        />
        <KpiCard
          label="Est. Reorder Value"
          value={formatINR(kpis.totalReorderValue, { decimals: false })}
          sublabel="Low-stock replenishment"
          icon={<Warehouse className="h-4 w-4" />}
          tone="warning"
        />
      </div>

      <Card>
        <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
            <Input
              placeholder="Search SKU, item name, or category..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLowStockOnly(false)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                !lowStockOnly
                  ? 'bg-[#4F46E5] text-white'
                  : 'bg-surface-muted text-muted hover:text-foreground'
              }`}
            >
              All Items
            </button>
            <button
              type="button"
              onClick={() => setLowStockOnly(true)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                lowStockOnly
                  ? 'bg-rose-600 text-white'
                  : 'bg-surface-muted text-muted hover:text-foreground'
              }`}
            >
              Low Stock Only ({kpis.lowStockCount})
            </button>
          </div>
        </CardContent>
      </Card>

      {rows.length === 0 ? (
        <EmptyState
          title="No matching inventory items"
          description="Try clearing the search query or low-stock filter."
          icon={<Boxes className="h-5 w-5" />}
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-surface-muted/60 text-left text-xs font-medium text-muted">
                <tr>
                  <th className="px-4 py-3">Item / SKU</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3 min-w-[190px]">Stock vs Reorder Point</th>
                  <th className="px-4 py-3">Signals</th>
                  <th className="px-4 py-3 text-right">Reorder Qty & Est.</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((item) => {
                  const barPct = Math.min(100, Math.max(4, Math.round((item.currentStock / Math.max(1, item.reorderPoint * 2)) * 100)));
                  const barColor = item.needsReorder
                    ? 'bg-rose-500'
                    : item.spareStockFlag
                      ? 'bg-emerald-500'
                      : 'bg-indigo-500';
                  return (
                    <tr key={item.id} className="hover:bg-surface-muted/40 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{item.name}</div>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                          <span className="font-mono">{item.sku}</span>
                          <span>·</span>
                          <span>{item.category}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div className="font-medium text-foreground">{item.departmentName ?? 'Shared'}</div>
                        <div className="text-muted">{item.warehouseLocation ?? '—'}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-baseline justify-between text-xs tabular-nums">
                          <span className={item.needsReorder ? 'font-semibold text-rose-600 dark:text-rose-400' : 'font-semibold text-foreground'}>
                            {item.currentStock} {item.unit}
                          </span>
                          <span className="text-muted">Min {item.reorderPoint}</span>
                        </div>
                        <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                          <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${barPct}%` }} />
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1.5">
                          {item.needsReorder ? (
                            <Badge variant="danger">Low stock</Badge>
                          ) : (
                            <Badge variant="success">
                              <CheckCircle2 className="h-3 w-3" />
                              Healthy
                            </Badge>
                          )}
                          {item.spareStockFlag && (
                            <Badge variant="brand">Spare stock</Badge>
                          )}
                          {!item.spareStockFlag && item.spareAlternatives.length > 0 && (
                            <Badge variant="warning" title={item.spareAlternatives.map((s) => `${s.departmentName}: ${s.spareQty} spare`).join(', ')}>
                              Spare in {item.spareAlternatives[0]?.departmentName}
                            </Badge>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        <div className="font-medium text-foreground">
                          {item.reorderQty} {item.unit}
                        </div>
                        <div className="text-xs text-muted">
                          {formatINR(item.reorderEstimatePaise, { decimals: false })}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {item.openReorderPr ? (
                          <Badge variant="brand" title={`Status: ${item.openReorderPr.prStatus}`}>
                            {item.openReorderPr.prNumber}
                          </Badge>
                        ) : (
                          <Button
                            size="sm"
                            variant={item.needsReorder ? 'default' : 'outline'}
                            disabled={reorderMutation.isPending}
                            onClick={() => reorderMutation.mutate(item.id)}
                          >
                            <PackagePlus className="h-3.5 w-3.5" />
                            Create Draft PR
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
