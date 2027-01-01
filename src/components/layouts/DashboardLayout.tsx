import { useState, useEffect, useRef, Suspense } from "react";
import { useNavigate, useLocation, Outlet } from "react-router-dom";
import { Layout, Menu, Modal } from "antd";
import dayjs from "dayjs";
import type { MenuProps } from "antd";
import {
  DashboardOutlined,
  TransactionOutlined,
  FundOutlined,
  PieChartOutlined,
  TagOutlined,
  AccountBookOutlined,
  CreditCardOutlined,
  RetweetOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  UserOutlined,
  LogoutOutlined,
  SafetyOutlined,
  EyeInvisibleOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import PrivacySettings from "@/components/common/PrivacySettings";
import { useSession, signOut } from "@/lib/auth-client";
import { IS_DEMO, startDemoOver } from "@/lib/demo";
import { useConfirmDelete } from "@/components/common/ConfirmDelete";
import { api } from "@/lib/api";
import { getUserId } from "@/lib/supabase";
import { PAGES, preloadCode, prefetchPage, whenIdle } from "@/lib/prefetch";
import { useIsMobile } from "@/hooks/useIsMobile";
import BottomNav from "@/components/navigation/BottomNav";
import FloatingActionButton from "@/components/common/FloatingActionButton";
import { FAB_EVENT } from "@/hooks/useFabAction";

const ACCENT = "#1ec98a";
const SIDER_BORDER = "rgba(255,255,255,0.08)";

const { Sider, Content } = Layout;

const SIDER_WIDTH = 200;
const SIDER_COLLAPSED_WIDTH = 80;

const topMenuItems: MenuProps["items"] = [
  { key: "/dashboard", icon: <DashboardOutlined />, label: "Dashboard" },
  {
    key: "/transactions",
    icon: <TransactionOutlined />,
    label: "Transactions",
  },
  { key: "/budgets", icon: <PieChartOutlined />, label: "Budgets" },
  { key: "/categories", icon: <TagOutlined />, label: "Categories" },
  { key: "/investments", icon: <FundOutlined />, label: "Investments" },
  { key: "/retirement", icon: <SafetyOutlined />, label: "Retirement" },
  { key: "/loans", icon: <AccountBookOutlined />, label: "Loans" },
  { key: "/instalments", icon: <CreditCardOutlined />, label: "Instalments" },
  { key: "/recurring", icon: <RetweetOutlined />, label: "Recurring" },
];

export default function DashboardLayout() {
  const [collapsed, setCollapsed] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { data: session } = useSession();
  const isMobile = useIsMobile();
  const contentRef = useRef<HTMLDivElement>(null);
  const catchUpDate = useRef<string | null>(null);

  // Catch-up: post any recurring transactions that have come due (there is no
  // server scheduler). Runs once a local day per user on this device (the date
  // is kept in localStorage, so reopening the app the same day skips it), and
  // again when the app comes back to the foreground on a new day, so a tab
  // left open overnight still posts. Saving a rule posts its own due items
  // (Recurring and Instalments pages), so a rule made today needn't wait.
  // Signals listeners to refetch. Failures are non-fatal and retried.
  useEffect(() => {
    const catchUp = async () => {
      if (document.visibilityState !== "visible") return;
      const today = dayjs().format("YYYY-MM-DD");
      if (catchUpDate.current === today) return;
      catchUpDate.current = today;
      // Waits for the sign-in check; nobody signed in, nothing to post.
      let uid: string;
      try {
        uid = await getUserId();
      } catch {
        catchUpDate.current = null;
        return;
      }
      const key = `recurring-run:${uid}`;
      try {
        if (localStorage.getItem(key) === today) return;
      } catch {
        // Storage blocked: run it, as before.
      }
      api
        .post<{ posted?: number }>("/recurring-transactions/run", {})
        .then((res) => {
          try {
            localStorage.setItem(key, today);
          } catch {
            // Storage blocked: it runs again next open, as before.
          }
          if ((res?.posted ?? 0) > 0) window.dispatchEvent(new Event("transaction-added"));
        })
        .catch(() => {
          catchUpDate.current = null;
        });
    };
    catchUp();
    document.addEventListener("visibilitychange", catchUp);
    return () => document.removeEventListener("visibilitychange", catchUp);
  }, []);

  // Once the first page has loaded, fetch in the background: every page's
  // code, and the Dashboard's and Transactions' data, so they open filled.
  useEffect(() => {
    const t = setTimeout(
      () =>
        whenIdle(() => {
          for (const route of Object.keys(PAGES)) preloadCode(route);
          prefetchPage("/dashboard");
          prefetchPage("/transactions");
        }),
      1500,
    );
    return () => clearTimeout(t);
  }, []);

  // Desktop menu: start loading a page when the pointer reaches its item.
  const onMenuPointer = (e: React.PointerEvent) => {
    const id = (e.target as HTMLElement).closest("[data-menu-id]")?.getAttribute("data-menu-id") ?? "";
    const at = id.indexOf("-/");
    if (at >= 0) prefetchPage(id.slice(at + 1));
  };

  // Reset scroll to the top on every page navigation. Desktop scrolls inside
  // the Content pane (overflow-auto); mobile scrolls the document.
  //
  // On iOS Chrome/Safari the dynamic bottom toolbar collapses as you scroll;
  // when you then navigate, the browser re-expands it and reflows the layout.
  // A single synchronous scroll fires mid-transition and lands short, so we
  // also re-assert after the next paint and target the scrolling element
  // directly (window.scrollTo alone is unreliable during that animation).
  useEffect(() => {
    const toTop = () => {
      window.scrollTo(0, 0);
      const doc = document.scrollingElement ?? document.documentElement;
      doc.scrollTop = 0;
      contentRef.current?.scrollTo(0, 0);
    };
    toTop();
    const raf = requestAnimationFrame(toTop);
    return () => cancelAnimationFrame(raf);
  }, [location.pathname]);
  const accent = ACCENT;
  const siderBorder = SIDER_BORDER;
  const brandTextColor = "#fff";

  const handleTopMenuClick: MenuProps["onClick"] = (e) => {
    navigate(e.key);
  };

  const handleSignOut = async () => {
    await signOut();
    navigate("/login");
  };

  // Demo: Start over takes Sign Out's place (there is no account to leave).
  const confirm = useConfirmDelete();
  const handleStartOver = () =>
    confirm(startDemoOver, {
      title: "Start over?",
      content: "Everything you added or changed in the demo goes, and the sample data comes back.",
      okText: "Start over",
      icon: <UndoOutlined />,
    });

  const contentMarginLeft = isMobile ? 0 : collapsed ? SIDER_COLLAPSED_WIDTH : SIDER_WIDTH;

  const bottomMenuItems: MenuProps["items"] = [
    {
      key: "profile",
      icon: <UserOutlined />,
      label: session?.user?.name ?? "User",
      disabled: true,
    },
    { key: "privacy", icon: <EyeInvisibleOutlined />, label: "Privacy" },
    IS_DEMO
      ? { key: "startover", icon: <UndoOutlined />, label: "Start over" }
      : { key: "signout", icon: <LogoutOutlined />, label: "Sign Out" },
    {
      key: "collapse",
      icon: collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />,
      label: collapsed ? "Expand" : "Collapse",
    },
  ];

  const handleBottomMenuClick: MenuProps["onClick"] = ({ key }) => {
    if (key === "privacy") setPrivacyOpen(true);
    else if (key === "signout") handleSignOut();
    else if (key === "startover") handleStartOver();
    else if (key === "collapse") setCollapsed((c) => !c);
  };

  // The FAB just signals "add" — the mounted page decides which form to open
  // (via useFabAction), so this stays page-agnostic.
  // Hide FAB on the form routes themselves so it doesn't sit on top of the
  // open drawer/modal.
  const isFormPage =
    location.pathname === "/transactions/new" ||
    location.pathname === "/investments/new" ||
    location.pathname === "/dashboard/income" ||
    location.pathname === "/dashboard/accounts/new" ||
    // One record, or its form: both are about that record, not adding another.
    location.pathname.startsWith("/dashboard/net-worth/") ||
    location.pathname === "/loans/new" ||
    location.pathname === "/retirement/new" ||
    location.pathname.endsWith("/edit") ||
    location.pathname.endsWith("/dividend");

  // Mobile: a fixed-height (100dvh) app shell where the content pane scrolls
  // internally and the bottom nav sits in normal flow. Because the document
  // body itself never scrolls, the browser's dynamic bottom toolbar stays put
  // and the nav doesn't get dragged out of place.
  if (isMobile) {
    return (
      <div
        className="app-shell"
        style={{
          height: "100dvh",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        <div className="top-edge" aria-hidden />
        <div
          ref={contentRef}
          className="p-3"
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            WebkitOverflowScrolling: "touch",
            background: "var(--bg)",
            // Clear the floating action button that overlays the pane's bottom.
            paddingBottom: "84px",
          }}
        >
          <Suspense fallback={null}>
            <Outlet />
          </Suspense>
        </div>
        {!isFormPage && (
          <FloatingActionButton
            onClick={() => window.dispatchEvent(new Event(FAB_EVENT))}
          />
        )}
        <BottomNav />
      </div>
    );
  }

  // Desktop keeps the locked-viewport architecture so the sidebar can sit
  // fixed alongside a scrollable content pane.
  return (
    <Layout className="h-screen overflow-hidden app-shell">
      {/* Desktop sidebar */}
      {!isMobile && (
        <Sider
          trigger={null}
          collapsible
          collapsed={collapsed}
          collapsedWidth={SIDER_COLLAPSED_WIDTH}
          width={SIDER_WIDTH}
          className="app-sider"
          style={{
            position: "fixed",
            left: 0,
            top: 0,
            bottom: 0,
            zIndex: 30,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            borderRight: `1px solid ${siderBorder}`,
          }}
        >
          <div
            className="h-16 flex items-center shrink-0"
            style={{
              justifyContent: "center",
              padding: collapsed ? 0 : "0 16px",
              gap: 10,
              borderBottom: `1px solid ${siderBorder}`,
            }}
          >
            {!collapsed && (
              <span
                style={{
                  color: brandTextColor,
                  fontWeight: 600,
                  fontSize: 15,
                  whiteSpace: "nowrap",
                  letterSpacing: "-0.01em",
                }}
              >
                Financial App
              </span>
            )}
          </div>

          <div
            style={{ flex: 1, overflowY: "auto", overflowX: "hidden" }}
            onPointerOver={onMenuPointer}
            onPointerDown={onMenuPointer}
          >
            <Menu
              theme="dark"
              mode="inline"
              // By the first part, so a page under it (Net worth history) keeps it lit.
              selectedKeys={["/" + location.pathname.split("/")[1]]}
              items={topMenuItems}
              onClick={handleTopMenuClick}
              style={{ background: "transparent", borderInlineEnd: "none" }}
            />
          </div>

          <div
            className="shrink-0"
            style={{ borderTop: `1px solid ${siderBorder}` }}
          >
            <Menu
              theme="dark"
              mode="inline"
              selectedKeys={[]}
              items={bottomMenuItems}
              onClick={handleBottomMenuClick}
              style={{ background: "transparent", borderInlineEnd: "none" }}
            />
          </div>
        </Sider>
      )}

      {/* Main content */}
      <Layout
        style={{ marginLeft: contentMarginLeft, transition: "margin 0.2s" }}
        className="flex flex-col h-screen"
      >
        <Content ref={contentRef} className="flex-1 overflow-auto p-6">
          <Suspense fallback={null}>
            <Outlet />
          </Suspense>
        </Content>
      </Layout>

      <Modal
        open={privacyOpen}
        onCancel={() => setPrivacyOpen(false)}
        title={
          <span className="flex items-center gap-2">
            <EyeInvisibleOutlined /> Privacy
          </span>
        }
        width={480}
        footer={
          <button className="btn-pill btn-primary" onClick={() => setPrivacyOpen(false)}>
            Done
          </button>
        }
      >
        <PrivacySettings />
        <div style={{ color: "var(--t3)", fontSize: 13, marginTop: 8, padding: "0 10px" }}>
          Saved on this computer only. The eye at the top of every page shows or hides amounts at any time.
        </div>
      </Modal>
    </Layout>
  );
}
