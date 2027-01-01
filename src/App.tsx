import { lazy } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { ConfigProvider, theme, App as AntdApp } from "antd";
import { useSession } from "@/lib/auth-client";
import { hasStoredSession } from "@/lib/supabase";
import DashboardLayout from "@/components/layouts/DashboardLayout";
import Login from "@/pages/Login";
import { PAGES } from "@/lib/prefetch";
import { ConfirmDeleteProvider } from "@/components/common/ConfirmDelete";

// Each page is its own file, downloaded the first time it opens (or earlier,
// in the background: lib/prefetch.ts), so opening the app downloads less.
const Dashboard = lazy(PAGES["/dashboard"].code);
const NetWorth = lazy(PAGES["/dashboard/net-worth"].code);
const Transactions = lazy(PAGES["/transactions"].code);
const Budgets = lazy(PAGES["/budgets"].code);
const Investments = lazy(PAGES["/investments"].code);
const Loans = lazy(PAGES["/loans"].code);
const Retirement = lazy(PAGES["/retirement"].code);
const Instalments = lazy(PAGES["/instalments"].code);
const RecurringTransactions = lazy(PAGES["/recurring"].code);
const Categories = lazy(PAGES["/categories"].code);

const ACCENT = "#1ec98a";
const BORDER = "rgba(255,255,255,0.34)";

// While the app checks the sign-in (a token renewal can take ~0.6 s), draw
// the app straight away when this device has a saved sign-in: the menu and the
// page's loading look show, and the page's requests wait for the check by
// themselves. No saved sign-in: the check answers at once, so draw nothing.
// Design: canvas row 17.
function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { data: session, isPending } = useSession();
  if (isPending) return hasStoredSession() ? <>{children}</> : null;
  if (!session) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function PublicRoute({ children }: { children: React.ReactNode }) {
  const { data: session, isPending } = useSession();
  if (isPending) return hasStoredSession() ? null : <>{children}</>;
  if (session) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <ConfigProvider
      theme={{
        algorithm: theme.darkAlgorithm,
        token: {
          colorPrimary: ACCENT,
          colorBorder: BORDER,
          borderRadius: 8,
          // Every elevated Ant surface inside forms (modals, drawers, select
          // dropdowns, date/color pickers, confirm dialogs) uses the same
          // panel color as the rest of the app.
          colorBgElevated: "#161c23",
        },
        components: {
          Input: {
            hoverBorderColor: ACCENT,
            activeBorderColor: ACCENT,
          },
        },
      }}
    >
      <AntdApp component={false}>
      <ConfirmDeleteProvider>
      <BrowserRouter>
        <Routes>
          <Route
            path="/login"
            element={
              <PublicRoute>
                <Login />
              </PublicRoute>
            }
          />
          <Route
            element={
              <ProtectedRoute>
                <DashboardLayout />
              </ProtectedRoute>
            }
          >
            {/* Transactions is the landing page; Dashboard lives at /dashboard */}
            <Route path="/" element={<Navigate to="/transactions" replace />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/dashboard/income" element={<Dashboard />} />
            <Route path="/dashboard/accounts/new" element={<Dashboard />} />
            <Route path="/dashboard/accounts/:id/edit" element={<Dashboard />} />
            {/* Net worth history: the list, one record, and the record form */}
            <Route path="/dashboard/net-worth" element={<NetWorth />} />
            <Route path="/dashboard/net-worth/new" element={<NetWorth />} />
            <Route path="/dashboard/net-worth/:id" element={<NetWorth />} />
            <Route path="/dashboard/net-worth/:id/edit" element={<NetWorth />} />
            {/* Accounts merged into the Dashboard; keep old links working */}
            <Route path="/accounts" element={<Navigate to="/dashboard" replace />} />
            {/* /new and /:id/edit render the same Transactions page —
                the drawer auto-opens based on the URL. Closing it navigates
                back to /transactions. */}
            <Route path="/transactions" element={<Transactions />} />
            <Route path="/transactions/new" element={<Transactions />} />
            <Route path="/transactions/:id/edit" element={<Transactions />} />
            <Route path="/budgets" element={<Budgets />} />
            <Route path="/categories" element={<Categories />} />
            <Route path="/investments" element={<Investments />} />
            <Route path="/investments/new" element={<Investments />} />
            <Route path="/retirement" element={<Retirement />} />
            <Route path="/retirement/new" element={<Retirement />} />
            <Route path="/retirement/:id/edit" element={<Retirement />} />
            <Route path="/retirement/:id/dividend" element={<Retirement />} />
            <Route path="/loans" element={<Loans />} />
            <Route path="/loans/new" element={<Loans />} />
            <Route path="/instalments" element={<Instalments />} />
            <Route path="/instalments/new" element={<Instalments />} />
            <Route path="/recurring" element={<RecurringTransactions />} />
            <Route path="/recurring/new" element={<RecurringTransactions />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
      </ConfirmDeleteProvider>
      </AntdApp>
    </ConfigProvider>
  );
}
