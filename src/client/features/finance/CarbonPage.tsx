import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  Check,
  Edit3,
  Factory,
  Leaf,
  Scale,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import { formatINRCompact } from '@shared/money.ts';
import { api } from '@/lib/api';
import { useAuth } from '@/app/AuthProvider';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from '@/components/shared/DataStates';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface EmissionFactor {
  id: string;
  category: string;
  vendorId: string | null;
  vendorName?: string | null;
  factorKgCo2PerInr: number;
  unit: string;
  sourceNote: string;
  isCustom: boolean;
  updatedAt: string;
}

interface CarbonResponse {
  isEstimate: true;
  methodology: string;
  disclaimer: string;
  invoiceCount: number;
  totalSpendPaise: number;
  totalKgCo2e: number;
  totalTonnesCo2e: number;
  avgIntensityKgPerLakhInr: number;
  byCategory: {
    category: string;
    spendPaise: number;
    kgCo2e: number;
    tonnesCo2e: number;
    factorUsed: number;
    invoiceCount: number;
    isCustom: boolean;
  }[];
  byVendor: {
    vendorId: string;
    vendorName: string;
    category: string;
    spendPaise: number;
    kgCo2e: number;
    tonnesCo2e: number;
    factorUsed: number;
    invoiceCount: number;
  }[];
  factors: EmissionFactor[];
}

export function CarbonPage() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const canEdit = user?.activeOrg?.role === 'admin' || user?.activeOrg?.role === 'finance';

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [editNote, setEditNote] = useState('');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['finance', 'carbon'],
    queryFn: () => api.get<CarbonResponse>('/finance/carbon'),
  });

  const updateMutation = useMutation({
    mutationFn: (payload: {
      category: string;
      vendorId: string | null;
      factorKgCo2PerInr: number;
      sourceNote?: string;
    }) => api.put('/finance/carbon/factors', payload),
    onSuccess: () => {
      toast.success('Emission factor updated & carbon estimate recalculated');
      setEditingId(null);
      void qc.invalidateQueries({ queryKey: ['finance', 'carbon'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to update emission factor');
    },
  });

  if (isLoading) {
    return (
      <div>
        <PageHeader title="Carbon Estimate" description="Rough spend-based CO2e estimates with editable factors." />
        <LoadingState />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div>
        <PageHeader title="Carbon Estimate" />
        <ErrorState
          message={error instanceof Error ? error.message : 'Unable to load carbon estimate'}
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  const startEdit = (f: EmissionFactor) => {
    setEditingId(f.id);
    setEditValue(String(f.factorKgCo2PerInr));
    setEditNote(f.sourceNote);
  };

  const saveEdit = (f: EmissionFactor) => {
    const num = Number(editValue);
    if (!Number.isFinite(num) || num <= 0 || num > 10) {
      toast.error('Enter a valid factor between 0.0001 and 10 kg CO2e / INR');
      return;
    }
    updateMutation.mutate({
      category: f.category,
      vendorId: f.vendorId,
      factorKgCo2PerInr: num,
      sourceNote: editNote.trim() || undefined,
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Carbon Estimate"
        description="Directional Scope 3 procurement estimate derived from invoice spend × editable emission factors."
        badge={<Badge variant="warning">Rough Proxy Estimate</Badge>}
      />

      {/* Prominent Amber Disclaimer Banner */}
      <div
        role="note"
        className="flex items-start gap-3 rounded-xl border border-amber-300/80 bg-amber-50 p-4 text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200"
      >
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="text-xs leading-relaxed">
          <p className="font-semibold">
            Rough spend-based estimate — use editable factors to refine
          </p>
          <p className="mt-0.5 opacity-90">{data.disclaimer}</p>
        </div>
      </div>

      <DraggableKpiGrid
        storageKey="pf_kpi_carbon"
        items={[
          {
            id: 'carbon_total',
            label: 'Est. Emissions (Total)',
            value: `${data.totalTonnesCo2e} tCO2e`,
            sublabel: `${data.totalKgCo2e.toLocaleString('en-IN')} kg CO2e`,
            icon: <Leaf className="h-4 w-4" />,
            tone: 'warning',
          },
          {
            id: 'carbon_intensity',
            label: 'Emission Intensity',
            value: `${data.avgIntensityKgPerLakhInr} kg`,
            sublabel: 'per ₹1 Lakh of spend',
            icon: <Scale className="h-4 w-4" />,
          },
          {
            id: 'carbon_spend',
            label: 'Spend Covered',
            value: formatINRCompact(data.totalSpendPaise),
            sublabel: `${data.invoiceCount} approved/paid invoices`,
            icon: <Factory className="h-4 w-4" />,
            tone: 'brand',
          },
          {
            id: 'carbon_factors',
            label: 'Editable Factors',
            value: String(data.factors.length),
            sublabel: `${data.factors.filter((f) => f.isCustom).length} custom org override(s)`,
            icon: <Edit3 className="h-4 w-4" />,
          },
        ]}
      />

      {/* Category & Vendor Charts */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Est. Emissions by Category</CardTitle>
            <CardDescription>kg CO2e calculated from spend-based proxy factors</CardDescription>
          </CardHeader>
          <CardContent className="h-[280px] pt-2">
            {data.byCategory.length === 0 ? (
              <EmptyState title="No invoice spend" description="Approve or pay invoices to see category emissions." />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.byCategory} layout="vertical" margin={{ top: 4, right: 20, left: 20, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border" opacity={0.5} />
                  <XAxis type="number" tick={{ fontSize: 11 }} stroke="#94a3b8" tickLine={false} axisLine={false} />
                  <YAxis type="category" dataKey="category" tick={{ fontSize: 11 }} stroke="#94a3b8" tickLine={false} axisLine={false} width={110} />
                  <Tooltip
                    formatter={(val: number) => [`${val.toLocaleString('en-IN')} kg CO2e`, 'Estimated']}
                    contentStyle={{
                      backgroundColor: 'var(--surface)',
                      border: '1px solid var(--border)',
                      borderRadius: '10px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="kgCo2e" fill="#10B981" radius={[0, 6, 6, 0]} maxBarSize={26} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Est. Emissions by Vendor</CardTitle>
            <CardDescription>Top suppliers by estimated CO2e footprint</CardDescription>
          </CardHeader>
          <CardContent className="h-[280px] pt-2">
            {data.byVendor.length === 0 ? (
              <EmptyState title="No vendor spend" description="Approve or pay invoices to see vendor emissions." />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={data.byVendor.slice(0, 8).map((v) => ({
                    ...v,
                    shortName: v.vendorName.split(' ').slice(0, 2).join(' '),
                  }))}
                  layout="vertical"
                  margin={{ top: 4, right: 20, left: 20, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border" opacity={0.5} />
                  <XAxis type="number" tick={{ fontSize: 11 }} stroke="#94a3b8" tickLine={false} axisLine={false} />
                  <YAxis type="category" dataKey="shortName" tick={{ fontSize: 11 }} stroke="#94a3b8" tickLine={false} axisLine={false} width={115} />
                  <Tooltip
                    formatter={(val: number) => [`${val.toLocaleString('en-IN')} kg CO2e`, 'Estimated']}
                    contentStyle={{
                      backgroundColor: 'var(--surface)',
                      border: '1px solid var(--border)',
                      borderRadius: '10px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="kgCo2e" fill="#4F46E5" radius={[0, 6, 6, 0]} maxBarSize={26} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Inline Editable Emission Factors Table */}
      <Card>
        <CardHeader>
          <CardTitle>Emission Factors (kg CO2e per INR)</CardTitle>
          <CardDescription>
            {canEdit
              ? 'Admin and Finance users can override proxy factors inline with audited updates.'
              : 'Read-only view. Ask an Admin or Finance lead to refine custom factors.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-y border-border bg-surface-muted/60 text-muted">
                <tr>
                  <th className="px-4 py-3 text-left font-medium">Category</th>
                  <th className="px-4 py-3 text-right font-medium">Factor (kg CO2e / ₹)</th>
                  <th className="px-4 py-3 text-left font-medium">Source / Note</th>
                  <th className="px-4 py-3 text-left font-medium">Type</th>
                  {canEdit && <th className="px-4 py-3 text-right font-medium">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.factors.length === 0 ? (
                  <tr>
                    <td
                      colSpan={canEdit ? 5 : 4}
                      className="px-4 py-8 text-center text-xs text-muted"
                    >
                      No emission factors available yet.
                    </td>
                  </tr>
                ) : (
                  data.factors.map((f) => {
                  const isEditing = editingId === f.id;
                  return (
                    <tr key={f.id} className="hover:bg-surface-muted/30">
                      <td className="px-4 py-3 font-medium text-foreground">
                        <div>{f.category}</div>
                        {f.vendorId && (
                          <div className="mt-0.5 text-[10px] font-normal text-muted">
                            Vendor override: {f.vendorName ?? f.vendorId}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {isEditing ? (
                          <Input
                            type="number"
                            step="0.0001"
                            min="0.0001"
                            max="10"
                            value={editValue}
                            onChange={(e) => setEditValue(e.target.value)}
                            className="ml-auto h-8 w-28 text-right"
                          />
                        ) : (
                          <span className="font-semibold text-foreground">{f.factorKgCo2PerInr}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-muted">
                        {isEditing ? (
                          <Input
                            value={editNote}
                            onChange={(e) => setEditNote(e.target.value)}
                            className="h-8"
                            placeholder="Source or methodology note"
                          />
                        ) : (
                          f.sourceNote
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant={f.isCustom ? 'brand' : 'outline'}>
                          {f.isCustom ? 'Custom' : 'Default Proxy'}
                        </Badge>
                      </td>
                      {canEdit && (
                        <td className="px-4 py-3 text-right">
                          {isEditing ? (
                            <div className="inline-flex items-center gap-1">
                              <Button
                                size="icon-sm"
                                variant="success"
                                onClick={() => saveEdit(f)}
                                disabled={updateMutation.isPending}
                                aria-label="Save factor"
                              >
                                <Check className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                onClick={() => setEditingId(null)}
                                aria-label="Cancel edit"
                              >
                                <X className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          ) : (
                            <Button size="sm" variant="outline" onClick={() => startEdit(f)}>
                              <Edit3 className="h-3.5 w-3.5" />
                              Edit
                            </Button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
