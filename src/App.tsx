import React from 'react';
import { MotionConfig } from 'framer-motion';
import { AuthProvider } from './context/AuthContext';
import { PageTransition } from './components/motion/MotionPrimitives';
import { AppProvider, useApp } from './context/AppContext';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { DashboardLayout } from './components/DashboardLayout';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SaaSAssistantPanel } from './components/SaaSAssistantPanel';
import { LandingPage } from './pages/LandingPage';
import { ForgotPasswordPage, LoginPage, RegisterPage } from './pages/AuthPages';
import { DashboardOverview } from './pages/DashboardOverview';
import { PagesView } from './pages/PagesView';
import { AIAgentView } from './pages/AIAgentView';
import { ProductsView } from './pages/ProductsView';
import { KnowledgeBaseView } from './pages/KnowledgeBaseView';
import { ConversationsView } from './pages/ConversationsView';
import { OrdersView } from './pages/OrdersView';
import { LeadsView } from './pages/LeadsView';
import { BillingView } from './pages/BillingView';
import { AnalyticsView } from './pages/AnalyticsView';
import { SettingsView } from './pages/SettingsView';
import { CommentAutomationView } from './pages/CommentAutomationView';
import { CourierSettingsView } from './pages/CourierSettingsView';
import { AdminPanelView } from './pages/AdminPanelView';
import { SuperAdminLayout } from './components/super-admin/SuperAdminLayout';
import { SuperAdminDashboardPage } from './pages/super-admin/SuperAdminDashboardPage';
import { SuperAdminClientsPage } from './pages/super-admin/SuperAdminClientsPage';
import { SuperAdminPagesPage } from './pages/super-admin/SuperAdminPagesPage';
import { SuperAdminCreditsPage } from './pages/super-admin/SuperAdminCreditsPage';
import { SuperAdminPaymentsRevenuePage } from './pages/super-admin/SuperAdminPaymentsRevenuePage';
import { SuperAdminPackagesPage } from './pages/super-admin/SuperAdminPackagesPage';
import { SuperAdminSettingsPage } from './pages/super-admin/SuperAdminSettingsPage';
import { SuperAdminAuditLogsPage } from './pages/super-admin/SuperAdminAuditLogsPage';

function AppRouter() {
  const { route } = useApp();

  if (route === '/') return <PageTransition transitionKey="landing"><LandingPage /></PageTransition>;
  if (route === '/login') return <PageTransition transitionKey="login"><LoginPage /></PageTransition>;
  if (route === '/register') return <PageTransition transitionKey="register"><RegisterPage /></PageTransition>;
  if (route === '/forgot-password') return <PageTransition transitionKey="forgot"><ForgotPasswordPage /></PageTransition>;

  if (route === '/dashboard/admin' || route.startsWith('/super-admin')) {
    let adminView: React.ReactNode = <AdminPanelView />;
    switch (route) {
      case '/dashboard/admin':
        adminView = <AdminPanelView />;
        break;
      case '/super-admin':
      case '/super-admin/dashboard':
        adminView = <SuperAdminDashboardPage />;
        break;
      case '/super-admin/clients':
        adminView = <SuperAdminClientsPage />;
        break;
      case '/super-admin/pages':
        adminView = <SuperAdminPagesPage />;
        break;
      case '/super-admin/credits':
        adminView = <SuperAdminCreditsPage />;
        break;
      case '/super-admin/payments':
        adminView = <SuperAdminPaymentsRevenuePage initialTab="payments" />;
        break;
      case '/super-admin/revenue':
        adminView = <SuperAdminPaymentsRevenuePage initialTab="revenue" />;
        break;
      case '/super-admin/packages':
        adminView = <SuperAdminPackagesPage />;
        break;
      case '/super-admin/settings':
        adminView = <SuperAdminSettingsPage />;
        break;
      case '/super-admin/audit-logs':
        adminView = <SuperAdminAuditLogsPage />;
        break;
      default:
        adminView = <AdminPanelView />;
    }
    return <SuperAdminLayout>{() => adminView}</SuperAdminLayout>;
  }

  let pageContent: React.ReactNode = <DashboardOverview />;
  switch (route) {
    case '/dashboard':
      pageContent = <DashboardOverview />;
      break;
    case '/dashboard/pages':
      pageContent = <PagesView />;
      break;
    case '/dashboard/ai-agent':
      pageContent = <AIAgentView />;
      break;
    case '/dashboard/products':
      pageContent = <ProductsView />;
      break;
    case '/dashboard/knowledge-base':
      pageContent = <KnowledgeBaseView />;
      break;
    case '/dashboard/conversations':
      pageContent = <ConversationsView />;
      break;
    case '/dashboard/orders':
      pageContent = <OrdersView />;
      break;
    case '/dashboard/leads':
      pageContent = <LeadsView />;
      break;
    case '/dashboard/billing':
      pageContent = <BillingView />;
      break;
    case '/dashboard/analytics':
      pageContent = <AnalyticsView />;
      break;
    case '/dashboard/comment-automation':
      pageContent = <CommentAutomationView />;
      break;
    case '/dashboard/settings':
      pageContent = <SettingsView />;
      break;
    case '/dashboard/settings/courier':
      pageContent = <CourierSettingsView />;
      break;
    default:
      pageContent = <DashboardOverview />;
  }

  return (
    <ProtectedRoute>
      <DashboardLayout>{pageContent}</DashboardLayout>
    </ProtectedRoute>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <AuthProvider>
          <AppProvider>
            <AppRouter />
            <SaaSAssistantPanel />
          </AppProvider>
        </AuthProvider>
      </ErrorBoundary>
    </MotionConfig>
  );
}
