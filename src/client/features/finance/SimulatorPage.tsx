import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Calculator,
  Leaf,
  Package,
  TrendingDown,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { DEFAULT_CATEGORIES } from '@shared/constants.ts';
import { formatINR, formatINRCompact, paiseToRupees, rupeesToPaise } from '@shared/money.ts';
import { api } from '@/lib/api';
import { DraggableKpiGrid } from '@/components/shared/DraggableKpiGrid';
import { ErrorState, PageHeader } from '@/components/shared/DataStates';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input, Label } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';

interface SimulatorResult {
  mode: 'vendor_switch' | 'bulk_discount';
  title: string;
  baseline: {
    subtotalPaise: number;
    taxPaise: number;
    extraCostPaise: number;
    totalPaise: number;
    cashWorkingCapitalImpactPaise: number;
    estimatedKgCo2e: number;
  };
  scenario: {
    subtotalPaise: number;
    taxPaise: number;
    extraCostPaise: number;
    totalPaise: number;
    cashWorkingCapitalImpactPaise: number;
    estimatedKgCo2e: number;
  };
  delta: {
    netSavingsPaise: number;
    savingsPct: number;
    cashFlowImpactPaise: number;
    carbonDeltaKgCo2e: number;
  };
  recommendation: string;
  disclaimer: string;
}

export function SimulatorPage() {
  const [mode, setMode] = useState<'vendor_switch' | 'bulk_discount'>('vendor_switch');

  // Vendor switch state (rupees in UI, converted to integer paise for API)
  const [vsCategory, setVsCategory] = useState<string>('IT Hardware');
  const [vsQty, setVsQty] = useState(50);
  const [vsBasePrice, setVsBasePrice] = useState(42000);
  const [vsTargetPrice, setVsTargetPrice] = useState(38500);
  const [vsBaseTerms, setVsBaseTerms] = useState(30);
  const [vsTargetTerms, setVsTargetTerms] = useState(45);
  const [vsCostOfCapital, setVsCostOfCapital] = useState(12);
  const [vsBaseVendor, setVsBaseVendor] = useState('Current Vendor');
  const [vsTargetVendor, setVsTargetVendor] = useState('Alternative Vendor');

  // Bulk discount state
  const [bdCategory, setBdCategory] = useState<string>('Office Supplies');
  const [bdAnnualQty, setBdAnnualQty] = useState(1200);
  const [bdUnitPrice, setBdUnitPrice] = useState(650);
  const [bdDiscountPct, setBdDiscountPct] = useState(10);
  const [bdBaseOrders, setBdBaseOrders] = useState(12);
  const [bdBulkOrders, setBdBulkOrders] = useState(4);
  const [bdShipping, setBdShipping] = useState(3500);
  const [bdHoldingPct, setBdHoldingPct] = useState(4);

  const simMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      api.post<SimulatorResult>('/finance/simulator/what-if', payload),
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (mode === 'vendor_switch') {
        simMutation.mutate({
          mode: 'vendor_switch',
          category: vsCategory,
          quantity: Math.max(1, vsQty),
          baselineUnitPricePaise: rupeesToPaise(Math.max(0, vsBasePrice)),
          targetUnitPricePaise: rupeesToPaise(Math.max(0, vsTargetPrice)),
          taxRateBps: 1800,
          baselinePaymentTermsDays: vsBaseTerms,
          targetPaymentTermsDays: vsTargetTerms,
          costOfCapitalPct: vsCostOfCapital,
          baselineVendorName: vsBaseVendor,
          targetVendorName: vsTargetVendor,
        });
      } else {
        simMutation.mutate({
          mode: 'bulk_discount',
          category: bdCategory,
          annualQuantity: Math.max(1, bdAnnualQty),
          unitPricePaise: rupeesToPaise(Math.max(0, bdUnitPrice)),
          bulkDiscountPct: bdDiscountPct,
          taxRateBps: 1800,
          baselineOrdersPerYear: Math.max(1, bdBaseOrders),
          bulkOrdersPerYear: Math.max(1, bdBulkOrders),
          shippingCostPerOrderPaise: rupeesToPaise(Math.max(0, bdShipping)),
          holdingCostPct: bdHoldingPct,
        });
      }
    }, 180);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    mode,
    vsCategory,
    vsQty,
    vsBasePrice,
    vsTargetPrice,
    vsBaseTerms,
    vsTargetTerms,
    vsCostOfCapital,
    vsBaseVendor,
    vsTargetVendor,
    bdCategory,
    bdAnnualQty,
    bdUnitPrice,
    bdDiscountPct,
    bdBaseOrders,
    bdBulkOrders,
    bdShipping,
    bdHoldingPct,
  ]);

  const result = simMutation.data;
  const chartData = result
    ? [
        { name: 'Baseline Total', value: Math.round(paiseToRupees(result.baseline.totalPaise)), color: '#94a3b8' },
        { name: 'Scenario Total', value: Math.round(paiseToRupees(result.scenario.totalPaise)), color: result.delta.netSavingsPaise >= 0 ? '#10B981' : '#F43F5E' },
      ]
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="What-If Simulator"
        description="Model vendor switches and bulk buying trade-offs with deterministic integer-paise math."
        actions={
          <div className="flex rounded-lg border border-border bg-surface p-1">
            <Button
              size="sm"
              variant={mode === 'vendor_switch' ? 'default' : 'ghost'}
              onClick={() => setMode('vendor_switch')}
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              Vendor Switch
            </Button>
            <Button
              size="sm"
              variant={mode === 'bulk_discount' ? 'default' : 'ghost'}
              onClick={() => setMode('bulk_discount')}
            >
              <Package className="h-3.5 w-3.5" />
              Bulk Buying
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Controls Panel */}
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calculator className="h-4 w-4 text-[#4F46E5]" />
              {mode === 'vendor_switch' ? 'Vendor Switch Parameters' : 'Bulk Buying Parameters'}
            </CardTitle>
            <CardDescription>Adjust sliders and values to recalculate live</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {mode === 'vendor_switch' ? (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Current Vendor</Label>
                    <Input value={vsBaseVendor} onChange={(e) => setVsBaseVendor(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Alternative Vendor</Label>
                    <Input value={vsTargetVendor} onChange={(e) => setVsTargetVendor(e.target.value)} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Category</Label>
                  <select
                    value={vsCategory}
                    onChange={(e) => setVsCategory(e.target.value)}
                    className="h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
                  >
                    {DEFAULT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between">
                    <Label>Annual Quantity</Label>
                    <span className="text-xs font-semibold tabular-nums">{vsQty} units</span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={500}
                    value={vsQty}
                    onChange={(e) => setVsQty(Number(e.target.value))}
                    className="w-full accent-[#4F46E5]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Current Unit Price (₹)</Label>
                    <Input type="number" min={0} value={vsBasePrice} onChange={(e) => setVsBasePrice(Number(e.target.value))} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>New Unit Price (₹)</Label>
                    <Input type="number" min={0} value={vsTargetPrice} onChange={(e) => setVsTargetPrice(Number(e.target.value))} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Current Terms (days)</Label>
                    <Input type="number" min={0} max={180} value={vsBaseTerms} onChange={(e) => setVsBaseTerms(Number(e.target.value))} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>New Terms (days)</Label>
                    <Input type="number" min={0} max={180} value={vsTargetTerms} onChange={(e) => setVsTargetTerms(Number(e.target.value))} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between">
                    <Label>Cost of Capital (APR)</Label>
                    <span className="text-xs font-semibold tabular-nums">{vsCostOfCapital}%</span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={24}
                    step={0.5}
                    value={vsCostOfCapital}
                    onChange={(e) => setVsCostOfCapital(Number(e.target.value))}
                    className="w-full accent-[#4F46E5]"
                  />
                </div>
              </>
            ) : (
              <>
                <div className="space-y-1.5">
                  <Label>Category</Label>
                  <select
                    value={bdCategory}
                    onChange={(e) => setBdCategory(e.target.value)}
                    className="h-9 w-full rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
                  >
                    {DEFAULT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Annual Quantity</Label>
                    <Input type="number" min={1} value={bdAnnualQty} onChange={(e) => setBdAnnualQty(Number(e.target.value))} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Regular Unit Price (₹)</Label>
                    <Input type="number" min={0} value={bdUnitPrice} onChange={(e) => setBdUnitPrice(Number(e.target.value))} />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <div className="flex justify-between">
                    <Label>Bulk Discount Offered</Label>
                    <span className="text-xs font-semibold tabular-nums text-emerald-600">{bdDiscountPct}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={40}
                    step={0.5}
                    value={bdDiscountPct}
                    onChange={(e) => setBdDiscountPct(Number(e.target.value))}
                    className="w-full accent-[#4F46E5]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Baseline Orders / yr</Label>
                    <Input type="number" min={1} max={100} value={bdBaseOrders} onChange={(e) => setBdBaseOrders(Number(e.target.value))} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Bulk Orders / yr</Label>
                    <Input type="number" min={1} max={100} value={bdBulkOrders} onChange={(e) => setBdBulkOrders(Number(e.target.value))} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Shipping / Order (₹)</Label>
                    <Input type="number" min={0} value={bdShipping} onChange={(e) => setBdShipping(Number(e.target.value))} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Holding Cost (%)</Label>
                    <Input type="number" min={0} max={40} step={0.5} value={bdHoldingPct} onChange={(e) => setBdHoldingPct(Number(e.target.value))} />
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* Results Panel */}
        <div className="lg:col-span-7 space-y-4">
          {simMutation.isError && (
            <ErrorState
              message={
                simMutation.error instanceof Error
                  ? simMutation.error.message
                  : 'Unable to run simulation'
              }
            />
          )}
          {result && (
            <>
              <DraggableKpiGrid
                storageKey="pf_kpi_simulator"
                maxColumns={3}
                items={[
                  {
                    id: 'sim_net',
                    label:
                      result.delta.netSavingsPaise >= 0 ? 'Net Annual Savings' : 'Additional Cost',
                    value: formatINRCompact(Math.abs(result.delta.netSavingsPaise)),
                    delta: result.delta.savingsPct,
                    icon: <TrendingDown className="h-4 w-4" />,
                    tone: result.delta.netSavingsPaise >= 0 ? 'success' : 'danger',
                  },
                  {
                    id: 'sim_wc',
                    label: 'Cash / WC Impact',
                    value: `${result.delta.cashFlowImpactPaise >= 0 ? '+' : ''}${formatINRCompact(result.delta.cashFlowImpactPaise)}`,
                    sublabel:
                      result.delta.cashFlowImpactPaise >= 0
                        ? 'Working capital freed'
                        : 'Extra cash tied up',
                    icon: <Wallet className="h-4 w-4" />,
                    tone: result.delta.cashFlowImpactPaise >= 0 ? 'success' : 'warning',
                  },
                  {
                    id: 'sim_carbon',
                    label: 'Carbon Delta (Est.)',
                    value: `${result.delta.carbonDeltaKgCo2e > 0 ? '+' : ''}${result.delta.carbonDeltaKgCo2e} kg`,
                    sublabel: 'Rough spend-based CO2e',
                    icon: <Leaf className="h-4 w-4" />,
                    tone: result.delta.carbonDeltaKgCo2e <= 0 ? 'success' : 'warning',
                  },
                ]}
              />

              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0">
                  <div>
                    <CardTitle>{result.title}</CardTitle>
                    <CardDescription>{result.recommendation}</CardDescription>
                  </div>
                  <Badge variant={result.delta.netSavingsPaise >= 0 ? 'success' : 'danger'}>
                    {result.delta.netSavingsPaise >= 0 ? 'Positive ROI' : 'Cost Increase'}
                  </Badge>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="h-[230px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={chartData} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="currentColor" className="text-border" opacity={0.5} />
                        <XAxis dataKey="name" tick={{ fontSize: 12 }} stroke="#94a3b8" tickLine={false} axisLine={false} />
                        <YAxis
                          tickFormatter={(v: number) =>
                            v >= 1_00_000 ? `₹${(v / 1_00_000).toFixed(1)}L` : `₹${Math.round(v / 1000)}K`
                          }
                          tick={{ fontSize: 12 }}
                          stroke="#94a3b8"
                          tickLine={false}
                          axisLine={false}
                          width={64}
                        />
                        <Tooltip
                          formatter={(val: number) => [formatINR(val * 100, { decimals: false }), 'Total Cost']}
                          contentStyle={{
                            backgroundColor: 'var(--surface)',
                            border: '1px solid var(--border)',
                            borderRadius: '10px',
                            fontSize: '12px',
                          }}
                        />
                        <Bar dataKey="value" radius={[8, 8, 0, 0]} maxBarSize={72}>
                          {chartData.map((entry) => (
                            <Cell key={entry.name} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  {/* Side-by-side breakdown table */}
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <table className="w-full text-xs">
                      <thead className="bg-surface-muted/70 text-muted">
                        <tr>
                          <th className="px-3 py-2 text-left font-medium">Metric</th>
                          <th className="px-3 py-2 text-right font-medium">Baseline</th>
                          <th className="px-3 py-2 text-right font-medium">Scenario</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border tabular-nums">
                        <tr>
                          <td className="px-3 py-2 text-foreground">Subtotal (excl. GST)</td>
                          <td className="px-3 py-2 text-right">{formatINR(result.baseline.subtotalPaise, { decimals: false })}</td>
                          <td className="px-3 py-2 text-right font-medium">{formatINR(result.scenario.subtotalPaise, { decimals: false })}</td>
                        </tr>
                        <tr>
                          <td className="px-3 py-2 text-foreground">GST (18%)</td>
                          <td className="px-3 py-2 text-right">{formatINR(result.baseline.taxPaise, { decimals: false })}</td>
                          <td className="px-3 py-2 text-right font-medium">{formatINR(result.scenario.taxPaise, { decimals: false })}</td>
                        </tr>
                        <tr>
                          <td className="px-3 py-2 text-foreground">Shipping & Holding</td>
                          <td className="px-3 py-2 text-right">{formatINR(result.baseline.extraCostPaise, { decimals: false })}</td>
                          <td className="px-3 py-2 text-right font-medium">{formatINR(result.scenario.extraCostPaise, { decimals: false })}</td>
                        </tr>
                        <tr className="bg-surface-muted/40 font-semibold">
                          <td className="px-3 py-2.5 text-foreground">Total Landed Cost</td>
                          <td className="px-3 py-2.5 text-right">{formatINR(result.baseline.totalPaise, { decimals: false })}</td>
                          <td className="px-3 py-2.5 text-right text-[#4F46E5] dark:text-indigo-400">
                            {formatINR(result.scenario.totalPaise, { decimals: false })}
                          </td>
                        </tr>
                        <tr>
                          <td className="px-3 py-2 text-muted">Est. Carbon Footprint</td>
                          <td className="px-3 py-2 text-right text-muted">{result.baseline.estimatedKgCo2e} kg CO2e</td>
                          <td className="px-3 py-2 text-right text-muted">{result.scenario.estimatedKgCo2e} kg CO2e</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <p className="text-[11px] text-muted">{result.disclaimer}</p>
                </CardContent>
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
