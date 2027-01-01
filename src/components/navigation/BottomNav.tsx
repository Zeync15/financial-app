import { Fragment, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { Drawer, theme } from "antd";
import {
  UnorderedListOutlined,
  PieChartOutlined,
  DashboardOutlined,
  AppstoreOutlined,
  FundOutlined,
  TagOutlined,
  CreditCardOutlined,
  RetweetOutlined,
  LogoutOutlined,
  AccountBookOutlined,
  SafetyOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { signOut } from "@/lib/auth-client";
import { IS_DEMO, startDemoOver } from "@/lib/demo";
import { useConfirmDelete } from "@/components/common/ConfirmDelete";
import { prefetchPage } from "@/lib/prefetch";
import PrivacySettings from "@/components/common/PrivacySettings";

const { useToken } = theme;

interface NavTab {
  key: string;
  label: string;
  icon: React.ReactNode;
  route?: string;
}

const tabs: NavTab[] = [
  {
    key: "dashboard",
    label: "Dashboard",
    icon: <DashboardOutlined />,
    route: "/dashboard",
  },
  {
    key: "transaction",
    label: "Transactions",
    icon: <UnorderedListOutlined />,
    route: "/transactions",
  },
  {
    key: "investments",
    label: "Investments",
    icon: <FundOutlined />,
    route: "/investments",
  },
  {
    key: "loans",
    label: "Loans",
    icon: <AccountBookOutlined />,
    route: "/loans",
  },
  { key: "more", label: "More", icon: <AppstoreOutlined /> },
];

export default function BottomNav() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { token } = useToken();

  const confirm = useConfirmDelete();

  const handleSignOut = async () => {
    await signOut();
    navigate("/login");
  };

  // Demo: Start over takes Sign Out's place (there is no account to leave).
  const handleStartOver = () => {
    setDrawerOpen(false);
    confirm(startDemoOver, {
      title: "Start over?",
      content: "Everything you added or changed in the demo goes, and the sample data comes back.",
      okText: "Start over",
      icon: <UndoOutlined />,
    });
  };

  // By the first part, so a form or a page under a tab keeps it lit.
  const activeKey = tabs.find((t) => t.route === "/" + location.pathname.split("/")[1])?.key ?? "";

  const handleTabClick = (tab: NavTab) => {
    if (tab.key === "more") {
      setDrawerOpen(true);
    } else if (tab.route) {
      navigate(tab.route);
    }
  };

  // `end`: the last item (Sign Out, or Start over in the demo), under the Privacy section, with no chevron.
  const moreItems: {
    icon: React.ReactNode;
    label: string;
    route?: string;
    onClick: () => void;
    danger?: boolean;
    end?: boolean;
  }[] = [
    {
      icon: <PieChartOutlined />,
      label: "Budgets",
      route: "/budgets",
      onClick: () => {
        navigate("/budgets");
        setDrawerOpen(false);
      },
    },
    {
      icon: <TagOutlined />,
      label: "Categories",
      route: "/categories",
      onClick: () => {
        navigate("/categories");
        setDrawerOpen(false);
      },
    },
    {
      icon: <SafetyOutlined />,
      label: "Retirement",
      route: "/retirement",
      onClick: () => {
        navigate("/retirement");
        setDrawerOpen(false);
      },
    },
    {
      icon: <CreditCardOutlined />,
      label: "Instalments",
      route: "/instalments",
      onClick: () => {
        navigate("/instalments");
        setDrawerOpen(false);
      },
    },
    {
      icon: <RetweetOutlined />,
      label: "Recurring",
      route: "/recurring",
      onClick: () => {
        navigate("/recurring");
        setDrawerOpen(false);
      },
    },
    IS_DEMO
      ? { icon: <UndoOutlined />, label: "Start over", onClick: handleStartOver, end: true }
      : { icon: <LogoutOutlined />, label: "Sign Out", onClick: handleSignOut, danger: true, end: true },
  ];

  return (
    <>
      <nav
        className="z-50 flex items-stretch border-t pb-safe shrink-0"
        style={{
          height: "var(--bottom-nav-height)",
          // Extend the bar's own height past the nav row to fill the safe-area
          // (home-indicator) inset, since it now sits in normal flow.
          boxSizing: "content-box",
          background: "var(--sider-bg)",
          borderColor: token.colorBorderSecondary,
        }}
      >
        {tabs.map((tab) => {
          const isActive = tab.key === activeKey;
          return (
            <button
              key={tab.key}
              onClick={() => handleTabClick(tab)}
              // Start loading the page as the finger lands, ~100 ms before the tap counts.
              onPointerDown={() => tab.route && prefetchPage(tab.route)}
              className="flex flex-1 flex-col items-center justify-center gap-0.5 border-none bg-transparent cursor-pointer"
              style={{
                color: isActive ? token.colorPrimary : token.colorTextSecondary,
              }}
            >
              <span className="text-xl leading-none">{tab.icon}</span>
              <span className="text-[10px] leading-tight">{tab.label}</span>
            </button>
          );
        })}
      </nav>

      <Drawer
        placement="bottom"
        height="auto"
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        className="more-sheet"
        closable={false}
      >
        <div className="sheet-grip" />
        <div className="more-head">
          <span>More</span>
          <button className="more-x" onClick={() => setDrawerOpen(false)} aria-label="Close">
            ×
          </button>
        </div>
        <div className="more-list">
          {moreItems.map((item, i) => {
            const isLast = i === moreItems.length - 1 && item.end;
            return (
              <Fragment key={item.label}>
                {isLast && (
                  <>
                    <div className="more-sep" />
                    <div className="more-section">Privacy</div>
                    <PrivacySettings />
                    <div className="more-sep" />
                  </>
                )}
                <button
                  onClick={item.onClick}
                  onPointerDown={() => item.route && prefetchPage(item.route)}
                  className={"more-item" + (item.danger ? " more-danger" : "")}>
                  <span className="more-ic">{item.icon}</span>
                  <span className="more-lbl">{item.label}</span>
                  {!item.end && <span className="more-chev">›</span>}
                </button>
              </Fragment>
            );
          })}
        </div>
      </Drawer>
    </>
  );
}
