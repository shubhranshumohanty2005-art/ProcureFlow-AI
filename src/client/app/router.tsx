import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './AuthProvider';
import { ThemeProvider } from './ThemeProvider';
import { AppLayout } from '@/components/layout/AppLayout';
import { LoginPage } from '@/features/auth/LoginPage';
import { OnboardingPage } from '@/features/auth/OnboardingPage';
import { ModulePlaceholder } from '@/components/shared/ModulePlaceholder';
import { LoadingState } from '@/components/shared/DataStates';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, loading, user } = useAuth();
  if (loading) {
    return (
      <div className="p-8">
        <LoadingState />
      </div>
    );
  }
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  if (!user?.activeOrg) {
    return <Navigate to="/onboarding" replace />;
  }
  return <>{children}</>;
}

export function AppRouter() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route
              path="/"
              element={<Navigate to="/dashboard" replace />}
            />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/onboarding" element={<OnboardingPage />} />

            {/* Public email approval confirmation route (wired by Agent A) */}
            <Route
              path="/approve/:token"
              element={
                <ModulePlaceholder
                  title="Email Approval Confirmation"
                  description="Review and confirm approval or rejection via explicit POST action."
                  owner="Agent A"
                />
              }
            />

            <Route
              element={
                <ProtectedRoute>
                  <AppLayout />
                </ProtectedRoute>
              }
            >
              {/* Agent D: Finance & Analytics */}
              <Route path="/dashboard" element={<ModulePlaceholder title="Spending Dashboard" description="Real-time spend KPIs, budget utilization, and activity feed." owner="Agent D" />} />
              <Route path="/spend-chat" element={<ModulePlaceholder title="Spend Chat" description="Ask spending questions answered with text and interactive charts." owner="Agent D" />} />
              <Route path="/forecasting" element={<ModulePlaceholder title="Budget Forecasting" description="Per-department spend forecast and variance projection." owner="Agent D" />} />
              <Route path="/simulator" element={<ModulePlaceholder title="What-If Simulator" description="Model vendor switches and bulk buying discounts." owner="Agent D" />} />
              <Route path="/early-pay" element={<ModulePlaceholder title="Early Payment Optimizer" description="Capture 2/10 Net 30 discounts with implied APR ranking." owner="Agent D" />} />
              <Route path="/cash-flow" element={<ModulePlaceholder title="Cash Flow Calendar" description="Upcoming payables, early-pay cutoffs, and settled payouts." owner="Agent D" />} />
              <Route path="/carbon" element={<ModulePlaceholder title="Carbon Estimate" description="Rough spend-based CO2e estimates with editable emission factors." owner="Agent D" />} />

              {/* Agent A: Requests, Approvals & Budgets */}
              <Route path="/requests" element={<ModulePlaceholder title="Purchase Requests" description="Raise, submit, and track requests with duplicate detection." owner="Agent A" />} />
              <Route path="/approvals" element={<ModulePlaceholder title="Approvals Queue" description="Multi-step approvals with anti-self-approval enforcement." owner="Agent A" />} />
              <Route path="/budgets" element={<ModulePlaceholder title="Budgets & Approval Rules" description="Department budgets, thresholds, and routing rules." owner="Agent A" />} />
              <Route path="/analytics/bottlenecks" element={<ModulePlaceholder title="Approval Bottlenecks" description="Cycle time and pending aging analytics." owner="Agent A" />} />

              {/* Agent B: Vendors, Quotes, POs & Contracts */}
              <Route path="/vendors" element={<ModulePlaceholder title="Vendors & Risk Scorecards" description="Scorecards, risk breakdown, and bank-change verification." owner="Agent B" />} />
              <Route path="/vendor-portal" element={<ModulePlaceholder title="Vendor Portal" description="Vendor-scoped quotes, PO acknowledgements, and invoices." owner="Agent B" />} />
              <Route path="/quotes" element={<ModulePlaceholder title="Quotes & Smart Comparison" description="Side-by-side quote scoring, anomaly alerts, and negotiation drafts." owner="Agent B" />} />
              <Route path="/purchase-orders" element={<ModulePlaceholder title="Purchase Orders" description="Issue, track, and spot potential split orders." owner="Agent B" />} />
              <Route path="/contracts" element={<ModulePlaceholder title="Contract Tracker" description="Extract renewal dates and schedule expiry reminders." owner="Agent B" />} />

              {/* Agent C: Receipts, Inventory, Invoices, Fraud & Disputes */}
              <Route path="/receipts" element={<ModulePlaceholder title="Goods Receipts (GRN)" description="Confirm delivered quantities and damaged items." owner="Agent C" />} />
              <Route path="/inventory" element={<ModulePlaceholder title="Inventory Reorder" description="Low-stock alerts that generate draft purchase requests." owner="Agent C" />} />
              <Route path="/invoices" element={<ModulePlaceholder title="Invoice Review & 3-Way Match" description="Split-screen AI extraction, confidence flags, and match summary." owner="Agent C" />} />
              <Route path="/fraud" element={<ModulePlaceholder title="Fraud & Risk Alerts" description="Duplicate invoices, changed bank details, split orders, and price anomalies." owner="Agent C" />} />
              <Route path="/disputes" element={<ModulePlaceholder title="Returns & Disputes" description="Track vendor follow-ups until credit note is issued." owner="Agent C" />} />

              {/* Agent E: Channels & Operations */}
              <Route path="/quick-request" element={<ModulePlaceholder title="Voice & Text Requests" description="Speak or paste a request to pre-fill the purchase form." owner="Agent E" />} />
              <Route path="/notifications" element={<ModulePlaceholder title="Notifications & Telegram Bot" description="In-app feed and Telegram bot linking for approvals & deliveries." owner="Agent E" />} />

              {/* Core Admin */}
              <Route path="/audit" element={<ModulePlaceholder title="Audit Log" description="Immutable audit trail of state transitions and actions." owner="Core" />} />
              <Route path="/settings" element={<ModulePlaceholder title="Workspace Settings" description="Organization profile, members, and invites." owner="Core" />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}
