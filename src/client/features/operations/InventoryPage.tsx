import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Edit3,
  PackagePlus,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Warehouse,
  X,
} from 'lucide-react';
import { api, ApiClientError } from '@/lib/api';
import { useAuth } from '@/app/AuthProvider';
import { formatINR } from '@shared/money.ts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/shared/DataStates';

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

interface InventoryFormState {
  sku: string;
  name: string;
  category: string;
  unit: string;
  currentStock: string;
  reorderPoint: string;
  reorderQty: string;
  unitCostRupees: string;
  warehouseLocation: string;
}

const EMPTY_FORM: InventoryFormState = {
  sku: '',
  name: '',
  category: '',
  unit: 'units',
  currentStock: '0',
  reorderPoint: '10',
  reorderQty: '25',
  unitCostRupees: '0',
  warehouseLocation: '',
};

export function InventoryPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const role = user?.activeOrg?.role ?? 'employee';
  const canManage = role === 'warehouse' || role === 'admin';
  const canReorder = ['admin', 'finance', 'manager', 'warehouse'].includes(role);

  const [search, setSearch] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryRow | null>(null);
  const [form, setForm] = useState<InventoryFormState>(EMPTY_FORM);

  const inventoryQuery = useQuery({
    queryKey: ['operations', 'inventory'],
    queryFn: () => api.get<InventoryRow[]>('/operations/inventory'),
  });

  const openCreateModal = () => {
    setEditingItem(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEditModal = (item: InventoryRow) => {
    setEditingItem(item);
    setForm({
      sku: item.sku,
      name: item.name,
      category: item.category,
      unit: item.unit,
      currentStock: String(item.currentStock),
      reorderPoint: String(item.reorderPoint),
      reorderQty: String(item.reorderQty),
      unitCostRupees: String(Math.round(item.unitCostPaise / 100)),
      warehouseLocation: item.warehouseLocation ?? '',
    });
    setModalOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        sku: form.sku.trim(),
        name: form.name.trim(),
        category: form.category.trim(),
        unit: form.unit.trim() || 'units',
        currentStock: Math.max(0, Math.round(Number(form.currentStock) || 0)),
        reorderPoint: Math.max(0, Math.round(Number(form.reorderPoint) || 0)),
        reorderQty: Math.max(1, Math.round(Number(form.reorderQty) || 1)),
        unitCostPaise: Math.max(0, Math.round((Number(form.unitCostRupees) || 0) * 100)),
        warehouseLocation: form.warehouseLocation.trim() || null,
      };
      if (editingItem) {
        const { sku: _unused, ...patch } = payload;
        return api.patch(`/operations/inventory/${editingItem.id}`, patch);
      }
      return api.post('/operations/inventory', payload);
    },
    onSuccess: () => {
      toast.success(editingItem ? 'Inventory item updated' : 'Inventory item added');
      setModalOpen(false);
      setEditingItem(null);
      setForm(EMPTY_FORM);
      void qc.invalidateQueries({ queryKey: ['operations', 'inventory'] });
      void qc.invalidateQueries({ queryKey: ['finance', 'dashboard'] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to save inventory item');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (itemId: string) => api.delete(`/operations/inventory/${itemId}`),
    onSuccess: () => {
      toast.success('Inventory item deleted');
      void qc.invalidateQueries({ queryKey: ['operations', 'inventory'] });
      void qc.invalidateQueries({ queryKey: ['finance', 'dashboard'] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to delete inventory item');
    },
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
      void qc.invalidateQueries({ queryKey: ['procurement', 'requests'] });
      void qc.invalidateQueries({ queryKey: ['finance', 'dashboard'] });
    },
    onError: (err) => {
      toast.error(err instanceof ApiClientError ? err.message : 'Failed to create reorder PR');
    },
  });

  const allItems = useMemo(() => inventoryQuery.data ?? [], [inventoryQuery.data]);
  const rows = useMemo(() => {
    return allItems.filter((it) => {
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
  }, [allItems, lowStockOnly, search]);

  const kpis = useMemo(() => {
    const lowStock = allItems.filter((i) => i.needsReorder);
    const spareCount = allItems.filter((i) => i.spareStockFlag).length;
    const totalReorderValue = lowStock.reduce((s, i) => s + i.reorderEstimatePaise, 0);
    return {
      totalSkus: allItems.length,
      lowStockCount: lowStock.length,
      spareCount,
      totalReorderValue,
    };
  }, [allItems]);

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
        actions={
          canManage ? (
            <Button onClick={openCreateModal}>
              <Plus className="h-4 w-4" />
              Add Item
            </Button>
          ) : (
            <Badge variant="outline">Read-only ({role})</Badge>
          )
        }
      />

      <DraggableKpiGrid
        storageKey="pf_kpi_inventory"
        items={[
          {
            id: 'inv_skus',
            label: 'Tracked SKUs',
            value: String(kpis.totalSkus),
            sublabel: 'Across all warehouses',
            icon: <Boxes className="h-4 w-4" />,
            tone: 'brand',
          },
          {
            id: 'inv_low',
            label: 'Below Reorder Point',
            value: String(kpis.lowStockCount),
            sublabel: 'Action required',
            icon: <AlertTriangle className="h-4 w-4 text-rose-600" />,
            tone: kpis.lowStockCount > 0 ? 'danger' : 'success',
          },
          {
            id: 'inv_spare',
            label: 'Spare Stock Available',
            value: String(kpis.spareCount),
            sublabel: 'Redistributable surplus',
            icon: <Sparkles className="h-4 w-4 text-emerald-600" />,
            tone: 'success',
          },
          {
            id: 'inv_reorder',
            label: 'Est. Reorder Value',
            value: formatINR(kpis.totalReorderValue, { decimals: false }),
            sublabel: 'Low-stock replenishment',
            icon: <Warehouse className="h-4 w-4" />,
            tone: 'warning',
          },
        ]}
      />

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
          title={allItems.length === 0 ? 'No inventory items yet' : 'No matching inventory items'}
          description={
            allItems.length === 0
              ? 'Add your first warehouse SKU to track stock levels and reorder alerts.'
              : 'Try clearing the search query or low-stock filter.'
          }
          icon={<Boxes className="h-5 w-5" />}
          action={
            allItems.length === 0 && canManage ? (
              <Button size="sm" onClick={openCreateModal}>
                <Plus className="h-4 w-4" />
                Add Item
              </Button>
            ) : undefined
          }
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
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {item.openReorderPr ? (
                            <Badge variant="brand" title={`Status: ${item.openReorderPr.prStatus}`}>
                              {item.openReorderPr.prNumber}
                            </Badge>
                          ) : canReorder ? (
                            <Button
                              size="sm"
                              variant={item.needsReorder ? 'default' : 'outline'}
                              disabled={reorderMutation.isPending}
                              onClick={() => reorderMutation.mutate(item.id)}
                            >
                              <PackagePlus className="h-3.5 w-3.5" />
                              Create Draft PR
                            </Button>
                          ) : null}
                          {canManage && (
                            <>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => openEditModal(item)}
                                aria-label={`Edit ${item.name}`}
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={deleteMutation.isPending}
                                onClick={() => {
                                  if (window.confirm(`Delete inventory item "${item.name}" (${item.sku})?`)) {
                                    deleteMutation.mutate(item.id);
                                  }
                                }}
                                aria-label={`Delete ${item.name}`}
                              >
                                <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                              </Button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-border bg-surface p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-base font-semibold text-foreground">
                {editingItem ? `Edit ${editingItem.sku}` : 'Add Inventory Item'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  setEditingItem(null);
                  setForm(EMPTY_FORM);
                }}
                className="rounded-lg p-1 text-muted hover:bg-surface-muted cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>SKU *</Label>
                  <Input
                    value={form.sku}
                    disabled={Boolean(editingItem)}
                    onChange={(e) => setForm((f) => ({ ...f, sku: e.target.value }))}
                    placeholder="Enter unique SKU"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Category *</Label>
                  <Input
                    value={form.category}
                    onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                    placeholder="Enter category"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label>Item Name *</Label>
                <Input
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  placeholder="Enter item name"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label>Current Stock</Label>
                  <Input
                    type="number"
                    min={0}
                    value={form.currentStock}
                    onChange={(e) => setForm((f) => ({ ...f, currentStock: e.target.value }))}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Reorder Point</Label>
                  <Input
                    type="number"
                    min={0}
                    value={form.reorderPoint}
                    onChange={(e) => setForm((f) => ({ ...f, reorderPoint: e.target.value }))}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Reorder Qty</Label>
                  <Input
                    type="number"
                    min={1}
                    value={form.reorderQty}
                    onChange={(e) => setForm((f) => ({ ...f, reorderQty: e.target.value }))}
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label>Unit</Label>
                  <Input
                    value={form.unit}
                    onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))}
                    placeholder="units"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Unit Cost (₹)</Label>
                  <Input
                    type="number"
                    min={0}
                    value={form.unitCostRupees}
                    onChange={(e) => setForm((f) => ({ ...f, unitCostRupees: e.target.value }))}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Warehouse Location</Label>
                  <Input
                    value={form.warehouseLocation}
                    onChange={(e) => setForm((f) => ({ ...f, warehouseLocation: e.target.value }))}
                    placeholder="Rack / Zone"
                  />
                </div>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button
                variant="outline"
                onClick={() => {
                  setModalOpen(false);
                  setEditingItem(null);
                  setForm(EMPTY_FORM);
                }}
              >
                Cancel
              </Button>
              <Button
                disabled={
                  !form.sku.trim() ||
                  form.name.trim().length < 2 ||
                  !form.category.trim() ||
                  saveMutation.isPending
                }
                onClick={() => saveMutation.mutate()}
              >
                {saveMutation.isPending ? 'Saving...' : editingItem ? 'Save Changes' : 'Add Item'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
