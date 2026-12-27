import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './AuthProvider';
import { ThemeProvider } from './ThemeProvider';
import { AppLayout } from '@/components/layout/AppLayout';
import { LoginPage } from '@/features/auth/LoginPage';
import { OnboardingPage } from '@/features/auth/OnboardingPage';
import { LoadingState } from '@/components/shared/DataStates';

// Landing (public)
import { LandingPage } from '@/features/landing/LandingPage';

// Agent A: Requests, Approvals, Budgets, Bottlenecks & Email Approval
import { RequestsPage } from '@/features/requests/RequestsPage';
import { ApprovalsPage } from '@/features/requests/ApprovalsPage';
import { BudgetsPage } from '@/features/requests/BudgetsPage';
import { BottlenecksPage } from '@/features/requests/BottlenecksPage';
import { EmailApprovalPage } from '@/features/requests/EmailApprovalPage';

// Agent B: Vendors, Portal, Quotes, POs & Contracts
import { VendorsPage } from '@/features/sourcing/VendorsPage';
import { VendorPortalPage } from '@/features/sourcing/VendorPortalPage';
import { QuotesPage } from '@/features/sourcing/QuotesPage';
import { PurchaseOrdersPage } from '@/features/sourcing/PurchaseOrdersPage';
import { ContractsPage } from '@/features/sourcing/ContractsPage';

// Agent C: Receipts, Inventory, Invoices, Fraud & Disputes
import { ReceiptsPage } from '@/features/operations/ReceiptsPage';
import { InventoryPage } from '@/features/operations/InventoryPage';
import { InvoicesPage } from '@/features/operations/InvoicesPage';
import { FraudAlertsPage } from '@/features/operations/FraudAlertsPage';
import { DisputesPage } from '@/features/operations/DisputesPage';

// Agent D: Dashboard, Spend Chat, Forecasting, Simulator, Early Pay, Cash Flow & Carbon
import { DashboardPage } from '@/features/finance/DashboardPage';
import { SpendChatPage } from '@/features/finance/SpendChatPage';
import { ForecastingPage } from '@/features/finance/ForecastingPage';
import { SimulatorPage } from '@/features/finance/SimulatorPage';
import { EarlyPayPage } from '@/features/finance/EarlyPayPage';
import { CashFlowPage } from '@/features/finance/CashFlowPage';
import { CarbonPage } from '@/features/finance/CarbonPage';

// Agent E: Voice/Text Requests & Notifications/Telegram
import { QuickRequestPage } from '@/features/channels/QuickRequestPage';
import { NotificationsPage } from '@/features/channels/NotificationsPage';

// Core Admin
import { AuditLogPage } from '@/features/org/AuditLogPage';
import { SettingsPage } from '@/features/org/SettingsPage';

const VENDOR_ALLOWED_PREFIXES = ['/vendor-portal', '/invoices', '/disputes', '/notifications'];

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, loading, user } = useAuth();
  const location = useLocation();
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
  if (
    user.activeOrg.role === 'vendor' &&
    !VENDOR_ALLOWED_PREFIXES.some(
      (p) => location.pathname === p || location.pathname.startsWith(`${p}/`),
    )
  ) {
    return <Navigate to="/vendor-portal" replace />;
  }
  return <>{children}</>;
}

export function AppRouter() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Public routes */}
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/onboarding" element={<OnboardingPage />} />
            <Route path="/approve/:token" element={<EmailApprovalPage />} />

            {/* Authenticated workspace routes */}
            <Route
              element={
                <ProtectedRoute>
                  <AppLayout />
                </ProtectedRoute>
              }
            >
              {/* Finance & Analytics */}
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/spend-chat" element={<SpendChatPage />} />
              <Route path="/forecasting" element={<ForecastingPage />} />
              <Route path="/simulator" element={<SimulatorPage />} />
              <Route path="/early-pay" element={<EarlyPayPage />} />
              <Route path="/cash-flow" element={<CashFlowPage />} />
              <Route path="/carbon" element={<CarbonPage />} />

              {/* Requests, Approvals & Budgets */}
              <Route path="/requests" element={<RequestsPage />} />
              <Route path="/approvals" element={<ApprovalsPage />} />
              <Route path="/budgets" element={<BudgetsPage />} />
              <Route path="/analytics/bottlenecks" element={<BottlenecksPage />} />

              {/* Vendors, Quotes, POs & Contracts */}
              <Route path="/vendors" element={<VendorsPage />} />
              <Route path="/vendor-portal" element={<VendorPortalPage />} />
              <Route path="/quotes" element={<QuotesPage />} />
              <Route path="/purchase-orders" element={<PurchaseOrdersPage />} />
              <Route path="/contracts" element={<ContractsPage />} />

              {/* Receipts, Inventory, Invoices, Fraud & Disputes */}
              <Route path="/receipts" element={<ReceiptsPage />} />
              <Route path="/inventory" element={<InventoryPage />} />
              <Route path="/invoices" element={<InvoicesPage />} />
              <Route path="/fraud" element={<FraudAlertsPage />} />
              <Route path="/disputes" element={<DisputesPage />} />

              {/* Channels */}
              <Route path="/quick-request" element={<QuickRequestPage />} />
              <Route path="/notifications" element={<NotificationsPage />} />

              {/* Core Admin */}
              <Route path="/audit" element={<AuditLogPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  );
}
