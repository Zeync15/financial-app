import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { message } from "antd";
import dayjs from "dayjs";
import {
  RiseOutlined,
  PlusOutlined,
  ArrowUpOutlined,
  ArrowDownOutlined,
} from "@ant-design/icons";
import { api } from "@/lib/api";
import EmptyState from "@/components/common/EmptyState";
import { getRatesToMYR, peekRatesToMYR } from "@/lib/fxService";
import { MASK, amountsHidden, maskMoney, useAmountsHidden } from "@/lib/privacy";
import PrivacyToggle from "@/components/common/PrivacyToggle";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useFabAction } from "@/hooks/useFabAction";
import { EmojiIcon } from "@/components/common/CategoryIcon";
import { accountEmoji, loanEmoji } from "@/lib/typeEmoji";
import CategoryGrid from "@/components/common/CategoryGrid";
import { Busy, Sk, SkGroups } from "@/components/common/Skeleton";
import {
  Modal,
  FormBody,
  Row,
  Field,
  TextInput,
  AmountInput,
  SelectInput,
  FormFooter,
  useFormState,
} from "@/components/forms/FormKit";
import DemoChip from "@/components/common/DemoChip";
import DsrIncomeModal, { ScaleIcon } from "@/components/dashboard/DsrIncomeModal";
import {
  CASH_DATE_KEY,
  assetsOf,
  cashAtBroker,
  currentPosition,
  debtsOf,
  liquidOf,
  pctChange,
  round2,
  type NetWorthRecord,
} from "@/lib/netWorth";
import { DSR_INCOME_KEY, countedIncome, readDsrIncome, type DsrIncome } from "@/lib/dsrIncome";

// GET /dashboard: cash flow only. Net worth is worked out below from the
// accounts, loans, instalments and portfolios this page loads anyway.
interface CashflowData {
  monthlyIncome: number;
  monthlyExpense: number;
  yearlyGain: number;
}

interface Account {
  id: string;
  name: string;
  type: string;
  currency: string;
  institution: string | null;
  balance: string;
  isActive: boolean;
  updatedAt?: string;
  /** Second line for synthetic rows (investments, loans, instalments). */
  sub?: string;
  /** Emoji key for synthetic rows that pick their own (a loan's kind). */
  emoji?: string;
}

// In the order the New Account type grid shows them. "checking" keeps its
// database name and shows as the everyday bank account.
const ACCOUNT_TYPES = [
  { value: "checking", label: "Bank Account" },
  { value: "savings", label: "Savings" },
  { value: "cash", label: "Cash" },
  { value: "ewallet", label: "E-Wallet" },
  { value: "foreign_currency", label: "Foreign Currency" },
  { value: "credit_card", label: "Credit Card" },
  { value: "fixed_deposit", label: "Fixed Deposit" },
  { value: "unit_trust", label: "ASB / Unit Trust" },
  { value: "tabung_haji", label: "Tabung Haji" },
  { value: "gold", label: "Gold" },
  { value: "retirement", label: "Retirement Fund" },
  { value: "home", label: "Home" },
  { value: "car", label: "Car" },
  { value: "receivable", label: "Money Lent Out" },
  { value: "investment", label: "Investment" },
  { value: "loan", label: "Loan" },
];

// The account types as emoji tiles for the type grid.
const TYPE_TILES = ACCOUNT_TYPES.map((t) => ({
  id: t.value,
  name: t.label,
  icon: `emoji:${accountEmoji(t.value)}`,
}));

const TYPE_COLORS: Record<string, string> = {
  checking: "#1677ff",
  savings: "#52c41a",
  credit_card: "#ff4d4f",
  cash: "#fa8c16",
  ewallet: "#722ed1",
  foreign_currency: "#2f54eb",
  fixed_deposit: "#faad14",
  unit_trust: "#a0d911",
  tabung_haji: "#9254de",
  gold: "#d4b106",
  retirement: "#36cfc9",
  home: "#d48806",
  car: "#597ef7",
  receivable: "#ff85c0",
  investment: "#13c2c2",
  loan: "#fa541c",
  instalment: "#eb2f96",
};

// Display labels for every row type. Instalment isn't a real account type
// (it's a synthetic dashboard row), so it lives here rather than ACCOUNT_TYPES.
const TYPE_LABELS: Record<string, string> = {
  ...Object.fromEntries(ACCOUNT_TYPES.map((t) => [t.value, t.label])),
  instalment: "Instalment",
};

const ASSET_TYPES = new Set([
  "checking",
  "savings",
  "cash",
  "ewallet",
  "foreign_currency",
  "fixed_deposit",
  "unit_trust",
  "tabung_haji",
  "gold",
  "retirement",
  "home",
  "car",
  "receivable",
  "investment",
]);
// The Allocation tab lists the non-liquid types first, then the rest as in the grid.
const NON_LIQUID_TYPES = ["home", "retirement", "car"];
const ALLOCATION_TYPES = [
  ...NON_LIQUID_TYPES.map((v) => ACCOUNT_TYPES.find((t) => t.value === v)!),
  ...ACCOUNT_TYPES.filter((t) => !NON_LIQUID_TYPES.includes(t.value)),
];

// High-level groupings shown on the Accounts tab. Group totals reflect each
// row at face value — debt group totals are rendered negative.
const ACCOUNT_GROUPS: {
  id: string;
  title: string;
  types: string[];
  negative?: boolean;
}[] = [
  {
    id: "banking",
    title: "Banking & Cash",
    // Money you can spend now.
    types: ["checking", "savings", "cash", "ewallet", "foreign_currency"],
  },
  {
    id: "investments",
    title: "Investments",
    // Put away to grow; not for day-to-day spending.
    types: ["investment", "unit_trust", "fixed_deposit", "tabung_haji", "gold"],
  },
  { id: "owed", title: "Owed to You", types: ["receivable"] },
  // Takes time to turn into cash, and often bigger than everything else, so apart.
  { id: "nonliquid", title: "Non-liquid", types: NON_LIQUID_TYPES },
  {
    id: "loans",
    title: "Loans",
    types: ["credit_card", "loan"],
    negative: true,
  },
  {
    id: "instalments",
    title: "Instalments",
    types: ["instalment"],
    negative: true,
  },
];

const CUR_OPTS = ["MYR", "USD", "SGD", "EUR", "GBP", "JPY", "CNY"];

// Always the real figure; for strings built inside a memo, which must not
// freeze the mask in. Those get masked where they're drawn (maskMoney).
function fmtRaw(n: number) {
  return n.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmt(n: number) {
  return amountsHidden() ? MASK : fmtRaw(n);
}

interface AccountFormState {
  name: string;
  type: string;
  institution: string;
  currency: string;
  balance: string;
}

// What the form asks, by type. A home or car has no bank or balance: it has
// what the user thinks it is worth.
const isProperty = (type: string) => type === "home" || type === "car";
const BANK_HINTS = { name: "e.g. Maybank Savings", detail: "e.g. Maybank" };
const FORM_HINTS: Record<string, { name: string; detail: string }> = {
  home: { name: "e.g. Home, Cheras", detail: "e.g. Condo, 850 sq ft" },
  car: { name: "e.g. Myvi", detail: "e.g. 2022, 1.5 AV" },
  retirement: { name: "e.g. EPF", detail: "e.g. KWSP" },
};

function AccountModal({
  open,
  editing,
  onClose,
  onSubmit,
  onDelete,
}: {
  open: boolean;
  editing: Account | null;
  onClose: () => void;
  onSubmit: (v: AccountFormState) => Promise<void>;
  onDelete?: () => void;
}) {
  const initial: AccountFormState = useMemo(
    () => ({
      name: editing?.name ?? "",
      type: editing?.type ?? "savings",
      institution: editing?.institution ?? "",
      currency: editing?.currency ?? "MYR",
      balance: editing ? String(Number(editing.balance)) : "",
    }),
    [editing],
  );
  const { state, set, setState } = useFormState<AccountFormState>(open, initial);
  useEffect(() => {
    if (open) setState(initial);
  }, [open, initial, setState]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  // Gone as soon as something is changed.
  useEffect(() => setError(""), [open, state]);
  const property = isProperty(state.type);
  const hints = FORM_HINTS[state.type] ?? BANK_HINTS;

  const submit = async () => {
    const problem = !state.name.trim()
      ? "Enter a name."
      : property && !(Number(state.balance) > 0)
        ? "Enter what it’s worth today."
        : "";
    setError(problem);
    if (problem) return;
    setSaving(true);
    try {
      await onSubmit(state);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Edit Account" : "New Account"}
      icon={editing ? "pencil" : "plus"}
      fullscreen
      fill
    >
      <div className="fm-scroll">
        <FormBody>
          <Field label="Name" required>
            <TextInput value={state.name} onChange={(v) => set("name", v)} placeholder={hints.name} autoFocus />
          </Field>
          <Field label={property ? "Details" : "Institution"}>
            <TextInput value={state.institution} onChange={(v) => set("institution", v)} placeholder={hints.detail} />
          </Field>
          <Row>
            <Field label="Currency" required>
              <SelectInput value={state.currency} onChange={(v) => set("currency", v)} options={CUR_OPTS} />
            </Field>
            <Field label={property ? "Worth today" : "Balance"} required>
              <AmountInput value={state.balance} onChange={(v) => set("balance", v)} currency={state.currency} />
            </Field>
          </Row>
          {property && (
            <div className="field-hint" style={{ color: "var(--t2)" }}>
              Your own estimate of the full price today. Don’t take off the loan, it’s already counted. Update it about
              once a year.
            </div>
          )}
          <Field label="Type" required>
            <CategoryGrid
              categories={TYPE_TILES}
              value={state.type}
              onChange={(v) => set("type", v)}
              label="Account type"
            />
          </Field>
        </FormBody>
      </div>
      <div
        role="alert"
        className="fm-error"
        style={{ flex: "0 0 auto", fontSize: 13, color: "var(--neg)", paddingTop: error ? 8 : 0 }}
      >
        {error}
      </div>
      <FormFooter
        primary={editing ? "Save Changes" : "Add Account"}
        onPrimary={submit}
        onCancel={onClose}
        loading={saving}
        danger={editing ? "Delete" : undefined}
        onDanger={editing ? onDelete : undefined}
        confirm={
          editing
            ? { title: "Delete this account?", content: `${editing.name} will be removed. This can’t be undone.` }
            : undefined
        }
      />
    </Modal>
  );
}

const KPI_MAX_PX = 19;
// Desktop: the same size as Assets and Liabilities on the net worth card (heroAmount).
const desktopAmountPx = () => Math.min(20, Math.max(17, window.innerWidth * 0.014));
const KPI_MIN_PX = 14;

// The four pill numbers share one font size: 19px (17 to 20px on desktop), stepping down 1px at a
// time (to 14px at most) until the widest number fits its pill on one line.
// Measures the real text, so it follows the device's font.
function useKpiFontSize(isMobile: boolean, deps: unknown[]) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(KPI_MAX_PX);

  const fit = useCallback(() => {
    const box = ref.current;
    if (!box) return;
    const max = isMobile ? KPI_MAX_PX : desktopAmountPx();
    let next = max;
    box.querySelectorAll<HTMLElement>(".kpi-val").forEach((el) => {
      const text = el.firstElementChild as HTMLElement | null;
      const current = parseFloat(getComputedStyle(el).fontSize);
      const width = text?.getBoundingClientRect().width ?? 0;
      if (!width || !current) return;
      // Text width scales with font size, so work out its width at the max.
      const atMax = (width * max) / current;
      next = Math.min(next, Math.floor((max * el.clientWidth) / atMax));
    });
    setSize(Math.max(KPI_MIN_PX, next));
  }, [isMobile]);

  // Refit when the numbers change: while loading the pills hold grey blocks,
  // so the fit is redone (and the observer re-attached) once the data lands.
  useLayoutEffect(fit, [fit, ...deps]);

  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const ro = new ResizeObserver(fit);
    ro.observe(box);
    document.fonts?.ready.then(fit);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fit, ...deps]);

  return { ref, size };
}

function MiniStat({
  label,
  value,
  color,
  icon,
  onClick,
  fontSize,
}: {
  label: string;
  /** null while loading: a grey block in its place. */
  value: string | null;
  color?: string;
  icon: React.ReactNode;
  onClick?: () => void;
  fontSize: number;
}) {
  return (
    <div
      className={"panel" + (onClick ? " stat-click" : "")}
      style={{
        padding: "16px 18px",
        flex: 1,
        minWidth: 0,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
      }}
      onClick={onClick}
    >
      <div className="kpi-lbl">
        <span style={{ color: color ?? "var(--t3)", display: "inline-flex" }}>{icon}</span>
        {label}
      </div>
      <div
        className="kpi-val"
        style={{
          fontSize,
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          color: color ?? "var(--t1)",
        }}
      >
        {value == null ? <Sk w="64%" h="0.8em" inline /> : <span className="fade-in">{value}</span>}
      </div>
    </div>
  );
}

const HOLDING_TYPE_LABELS: Record<string, string> = {
  etf: "ETF",
  stock: "Stock",
  crypto: "Crypto",
  bond: "Bond",
  mutual_fund: "Mutual fund",
  reit: "REIT",
};

// "ETF · 10 units · + 23.3%": type, units, and gain against the average cost.
function holdingSub(h: HoldingLite) {
  const qty = Number(h.quantity);
  const parts = [
    HOLDING_TYPE_LABELS[h.type] ?? h.type,
    `${qty.toLocaleString("en-MY", { maximumFractionDigits: 4 })} ${qty === 1 ? "unit" : "units"}`,
  ];
  const cost = Number(h.avgCostPrice);
  if (h.currentPrice != null && cost > 0) {
    const pct = ((Number(h.currentPrice) - cost) / cost) * 100;
    parts.push(`${pct >= 0 ? "+" : "−"} ${Math.abs(pct).toFixed(1)}%`);
  }
  return parts.join(" · ");
}

const DEBT_TYPES = new Set(["credit_card", "loan", "instalment"]);

function AcctRow({ a, onClick, showBorder }: { a: Account; onClick: () => void; showBorder: boolean }) {
  const raw = Number(a.balance);
  const isDebt = DEBT_TYPES.has(a.type);
  // Debt-type rows are stored as positive magnitudes but read as negative.
  const balance = isDebt ? -Math.abs(raw) : raw;
  const typeLabel = TYPE_LABELS[a.type] ?? a.type;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => e.key === "Enter" && onClick()}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "12px 18px",
        cursor: "pointer",
        borderBottom: showBorder ? "1px solid var(--line-soft)" : "none",
      }}
    >
      <EmojiIcon emoji={a.emoji ?? accountEmoji(a.type)} size={36} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div
          style={{
            fontSize: 14,
            fontWeight: 600,
            color: "var(--t1)",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {a.name}
        </div>
        <div
          style={{
            fontSize: 12,
            color: a.sub ? "var(--t2)" : "var(--t3)",
            marginTop: 2,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {a.sub ? maskMoney(a.sub) : `${typeLabel}${a.institution ? ` · ${a.institution}` : ""}`}
        </div>
      </div>
      <div
        style={{
          flex: "0 0 auto",
          color: balance < 0 ? "var(--neg)" : "var(--t1)",
          fontWeight: 600,
          fontSize: 14,
          fontVariantNumeric: "tabular-nums",
          textAlign: "right",
        }}
      >
        {balance < 0 ? "− " : ""}
        {a.currency === "MYR" ? "RM" : a.currency} {fmt(Math.abs(balance))}
      </div>
    </div>
  );
}

function Donut({
  size = 190,
  thick = 24,
  data,
}: {
  size?: number;
  thick?: number;
  data: { color: string; pct: number }[];
}) {
  const r = (size - thick) / 2;
  const c = 2 * Math.PI * r;
  let off = 0;
  return (
    <svg width={size} height={size} style={{ transform: "rotate(-90deg)" }}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={thick} />
      {data.map((d, i) => {
        const len = (d.pct / 100) * c;
        const seg = (
          <circle
            key={i}
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke={d.color}
            strokeWidth={thick}
            strokeDasharray={`${len} ${c - len}`}
            strokeDashoffset={-off}
          />
        );
        off += len;
        return seg;
      })}
    </svg>
  );
}

// One allocation view: a donut with a centred total, plus a labelled bar per
// slice. Reused for both the assets and the liabilities breakdowns.
function AllocSection({
  data,
  centerLabel,
  centerValue,
  centerText,
  hidePct = false,
  money = fmt,
  isMobile,
}: {
  data: { label: string; val: number; pct: number; color: string }[];
  centerLabel: string;
  centerValue?: number;
  // When set, shown verbatim in the donut center instead of "RM {value}"
  // (e.g. the DSR percentage).
  centerText?: string;
  // Mask the per-slice percentages too (the DSR breakdown, where they give
  // the ratio away).
  hidePct?: boolean;
  // How amounts are formatted. Defaults to whole ringgit; pass `fmt` to keep
  // the two decimals (used by the DSR breakdown).
  money?: (n: number) => string;
  isMobile: boolean;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: isMobile ? "column" : "row",
        alignItems: isMobile ? "stretch" : "center",
        gap: isMobile ? 24 : 56,
        padding: isMobile ? "20px 18px" : "32px 32px",
      }}
    >
      <div
        style={{
          display: "grid",
          placeItems: "center",
          position: "relative",
          flexShrink: 0,
          alignSelf: isMobile ? "center" : "auto",
        }}
      >
        <Donut data={data} size={isMobile ? 160 : 190} thick={isMobile ? 20 : 24} />
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "grid",
            placeItems: "center",
            textAlign: "center",
          }}
        >
          <div>
            <div style={{ color: "var(--t3)", fontSize: 11 }}>{centerLabel}</div>
            <div
              style={{
                fontWeight: 700,
                fontSize: isMobile ? 16 : 18,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {centerText ?? `RM ${money(centerValue ?? 0)}`}
            </div>
          </div>
        </div>
      </div>
      <div style={{ flex: 1, width: "100%" }}>
        {data.map((d) => (
          <div className="bar-row" key={d.label} style={{ marginBottom: 18 }}>
            <div className="bar-top" style={{ fontSize: 14 }}>
              <span style={{ display: "flex", alignItems: "center", gap: 9 }}>
                <span
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: 2,
                    background: d.color,
                  }}
                />
                <span style={{ color: "var(--t1)", fontWeight: 600 }}>{d.label}</span>
              </span>
              <span
                style={{
                  color: "var(--t2)",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                RM {money(d.val)} · {hidePct ? MASK : `${d.pct}%`}
              </span>
            </div>
            <div className="bar-track" style={{ height: 9 }}>
              <div className="bar-fill" style={{ width: `${d.pct}%`, background: d.color }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface LoanLite {
  id: string;
  name: string;
  currency: string;
  monthlyPayment: number;
  remainingBalance: number;
  interestRate: string;
  paymentType?: string;
  loanTermMonths: number;
  monthsPaid: number;
  kind?: string | null;
}

interface HoldingLite {
  id: string;
  symbol: string;
  name: string | null;
  type: string;
  quantity: string;
  avgCostPrice: string;
  currentPrice: string | null;
  currency: string;
}
interface PortfolioLite {
  id: string;
  name: string;
  holdings: HoldingLite[];
}

export default function Dashboard() {
  // Start from what this tab already loaded (api.peek), so a second visit
  // shows the figures at once and refreshes them behind.
  const [data, setData] = useState<CashflowData | null>(() => api.peek<CashflowData>("/dashboard") ?? null);
  const [accounts, setAccounts] = useState<Account[]>(() => api.peek<Account[]>("/accounts") ?? []);
  const [loans, setLoans] = useState<LoanLite[]>(() => api.peek<LoanLite[]>("/loans") ?? []);
  const [instalments, setInstalments] = useState<LoanLite[]>(() => api.peek<LoanLite[]>("/instalments") ?? []);
  const [portfolios, setPortfolios] = useState<PortfolioLite[]>(() => api.peek<PortfolioLite[]>("/portfolios") ?? []);
  const [rates, setRates] = useState<Record<string, number | null>>(() =>
    peekRatesToMYR(portfolios.flatMap((p) => p.holdings.map((h) => h.currency))),
  );
  const [loading, setLoading] = useState(true);
  const [accountDialog, setAccountDialog] = useState(false);
  const [editing, setEditing] = useState<Account | null>(null);
  const [tab, setTab] = useState<"accounts" | "allocation">("accounts");
  const [settings, setSettings] = useState<Record<string, string>>(
    () => api.peek<Record<string, string>>("/settings") ?? {},
  );
  const [savedIncome, setSavedIncome] = useState<DsrIncome | null>(() => readDsrIncome(settings));
  // Net worth history, newest first; null when it can't be loaded.
  const [records, setRecords] = useState<NetWorthRecord[] | null>(
    () => api.peek<NetWorthRecord[]>("/net-worth-records") ?? null,
  );
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  // The income and account forms are full pages on phones, so they have their own
  // addresses there and the back gesture closes them; on desktop they are dialogs.
  const { pathname } = useLocation();
  const onIncomePage = pathname === "/dashboard/income";
  const onAccountPage = pathname.startsWith("/dashboard/accounts/");
  const closeAccount = () => {
    setAccountDialog(false);
    if (onAccountPage) navigate("/dashboard", { replace: true });
  };
  const [incomeDialog, setIncomeDialog] = useState(false);
  const openIncome = () => (isMobile ? navigate("/dashboard/income") : setIncomeDialog(true));
  const closeIncome = () => {
    setIncomeDialog(false);
    if (onIncomePage) navigate("/dashboard", { replace: true });
  };
  useEffect(() => {
    // Opened straight at either address (a reload): start from the Dashboard, so
    // the form never shows amounts that are hidden or not loaded yet.
    if (onIncomePage || onAccountPage) navigate("/dashboard", { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const hidden = useAmountsHidden(); // re-render when the eye flips
  const kpi = useKpiFontSize(isMobile, [data, loans, savedIncome, hidden, loading]);

  // Everything in one parallel batch. The MYR rates for holding currencies
  // follow the portfolios inside the batch (cached across reloads), so the
  // first paint already shows investments in MYR.
  const load = () => {
    setLoading(true);
    return Promise.all([
      api.get<CashflowData>("/dashboard"),
      api.get<Account[]>("/accounts"),
      api.get<LoanLite[]>("/loans"),
      api.get<LoanLite[]>("/instalments"),
      api.get<PortfolioLite[]>("/portfolios").then(async (p) => {
        const currencies = p.flatMap((pf) => pf.holdings.map((h) => h.currency));
        const r = currencies.length ? await getRatesToMYR(currencies) : {};
        return [p, r] as const;
      }),
      api.get<Record<string, string>>("/settings"),
      // Only one line on the Net worth card, so the page never waits on it failing.
      api.get<NetWorthRecord[]>("/net-worth-records").catch(() => null),
    ])
      .then(([d, a, l, inst, [p, r], s, recs]) => {
        setData(d);
        setAccounts(a);
        setLoans(l);
        setInstalments(inst);
        setPortfolios(p);
        setRates(r);
        setSettings(s);
        setSavedIncome(readDsrIncome(s));
        setRecords(recs);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  // Net worth, worked out the same way as on the history page (lib/netWorth.ts).
  const totals = useMemo(() => {
    const lines = currentPosition({ accounts, portfolios, rates, loans, instalments, settings });
    const assets = assetsOf(lines);
    const liabilities = debtsOf(lines);
    return { assets, liquid: liquidOf(lines), liabilities, netWorth: round2(assets - liabilities) };
  }, [accounts, portfolios, rates, loans, instalments, settings]);

  const openCreate = () => {
    setEditing(null);
    if (isMobile) navigate("/dashboard/accounts/new");
    else setAccountDialog(true);
  };
  useFabAction(openCreate);
  const openEdit = (acc: Account) => {
    setEditing(acc);
    if (isMobile) navigate(`/dashboard/accounts/${acc.id}/edit`);
    else setAccountDialog(true);
  };

  const handleSubmit = async (v: AccountFormState) => {
    try {
      if (editing) {
        await api.put(`/accounts/${editing.id}`, {
          ...v,
          balance: String(v.balance || 0),
          isActive: editing.isActive,
        });
        message.success("Account updated");
      } else {
        await api.post("/accounts", {
          ...v,
          balance: String(v.balance || 0),
        });
        message.success("Account created");
      }
      closeAccount();
      load();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  const handleDelete = async () => {
    if (!editing) return;
    try {
      await api.delete(`/accounts/${editing.id}`);
      message.success("Account deleted");
      closeAccount();
      load();
    } catch (e: any) {
      message.error(e.message);
    }
  };

  // Synthetic, read-only account rows sourced from the Investments and Loans
  // pages so they show on the dashboard without being mirrored as real
  // financial accounts. Their ids are prefixed so clicks route to the source
  // page instead of opening the account editor. Values are MYR.
  const linkedRows = useMemo<Account[]>(() => {
    // One row per holding (across all portfolios), so each position shows on
    // the dashboard the same way it appears on the Investments page.
    const investmentRows = portfolios
      .flatMap((p) => p.holdings)
      .map((h) => {
        const native = Number(h.quantity) * Number(h.currentPrice ?? h.avgCostPrice);
        const rate = rates[h.currency] ?? 1;
        return { h, value: native * rate };
      })
      .filter(({ value }) => value > 0)
      .map(({ h, value }) => ({
        id: `pf-${h.id}`,
        name: h.symbol,
        type: "investment",
        currency: "MYR",
        institution: "Investment",
        balance: String(value),
        isActive: true,
        sub: holdingSub(h),
      }));

    const cash = cashAtBroker(settings);
    const cashAsOf = settings[CASH_DATE_KEY];
    const cashRows: Account[] = cash
      ? [
          {
            id: "pf-cash",
            name: "Cash at broker",
            type: "investment",
            currency: "MYR",
            institution: null,
            balance: String(cash),
            isActive: true,
            emoji: accountEmoji("cash"),
            sub: cashAsOf ? `Updated ${dayjs(cashAsOf).format("D MMM YYYY")}` : "Investment",
          },
        ]
      : [];

    const loanRows: Account[] = loans.map((l) => ({
      id: `loan-${l.id}`,
      name: l.name,
      type: "loan",
      currency: l.currency,
      institution: "Loan",
      balance: String(l.remainingBalance),
      isActive: true,
      emoji: loanEmoji(l.kind),
      sub: `${l.paymentType === "fixed" ? "Fixed rate" : "Reducing balance"} · ${Number(l.interestRate).toFixed(2)}% p.a. · ${l.monthsPaid}/${l.loanTermMonths} paid`,
    }));

    const instalmentRows: Account[] = instalments.map((l) => ({
      id: `inst-${l.id}`,
      name: l.name,
      type: "instalment",
      currency: l.currency,
      institution: "Instalment",
      balance: String(l.remainingBalance),
      isActive: true,
      sub: `RM ${fmtRaw(l.monthlyPayment)} a month · ${l.monthsPaid}/${l.loanTermMonths} paid`,
    }));

    return [...investmentRows, ...cashRows, ...loanRows, ...instalmentRows];
  }, [portfolios, rates, loans, instalments, settings]);

  // Non-liquid accounts are updated by hand now and then, so their rows say when.
  const displayAccounts = useMemo(
    () => [
      ...accounts.map((a) => {
        if (!NON_LIQUID_TYPES.includes(a.type) || !a.updatedAt) return a;
        const on = dayjs(a.updatedAt).format("D MMM YYYY");
        const sub = isProperty(a.type)
          ? [TYPE_LABELS[a.type], `valued ${on}`, a.institution].filter(Boolean).join(" · ")
          : `Updated ${on}`;
        return { ...a, sub };
      }),
      ...linkedRows,
    ],
    [accounts, linkedRows],
  );

  // Synthetic rows link to their source page; real accounts open the editor.
  const onRowClick = (a: Account) => {
    if (a.id.startsWith("pf-")) navigate("/investments");
    else if (a.id.startsWith("loan-")) navigate("/loans");
    else if (a.id.startsWith("inst-")) navigate("/instalments");
    else openEdit(a);
  };

  // Group accounts into the three high-level buckets. Each row inside a
  // group keeps its own type icon/colour; only the group total is aggregated.
  const groups = useMemo(() => {
    return ACCOUNT_GROUPS.map((g) => {
      const list = displayAccounts.filter(
        (a) => a.isActive && g.types.includes(a.type),
      );
      const sum = list.reduce((s, a) => s + Number(a.balance), 0);
      return {
        ...g,
        accounts: list,
        // For credit cards/loans we display debt as a positive magnitude,
        // then prefix the group total with a minus sign and render red.
        total: g.negative ? -Math.abs(sum) : sum,
      };
    }).filter((g) => g.accounts.length > 0);
  }, [displayAccounts]);

  // Allocation: by type, MYR-treating balances at face value.
  const allocation = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of displayAccounts) {
      if (!a.isActive) continue;
      if (!ASSET_TYPES.has(a.type)) continue;
      const bal = Number(a.balance);
      if (bal <= 0) continue;
      map.set(a.type, (map.get(a.type) ?? 0) + bal);
    }
    const total = [...map.values()].reduce((s, v) => s + v, 0) || 1;
    return ALLOCATION_TYPES.filter(({ value }) => map.has(value)).map(({ value, label }) => {
      const val = map.get(value)!;
      return {
        type: value,
        label,
        val,
        pct: Math.round((val / total) * 100),
        color: TYPE_COLORS[value] ?? "#8c8c8c",
      };
    });
  }, [displayAccounts]);

  // First load: the page draws at once and only the figures and rows are
  // grey blocks (canvas row 16). A reload after a save keeps the old figures.
  const skeleton = loading && !data;

  const netWorth = totals.netWorth;
  const totalAssets = totals.assets;
  const totalLiabilities = totals.liabilities;
  const monthlyIncome = data?.monthlyIncome ?? 0;
  const monthlyExpense = data?.monthlyExpense ?? 0;
  // Yearly gain = actual net (income − expenses) over the trailing 12 months.
  const yearlyGain = data?.yearlyGain ?? 0;
  // DSR = monthly loan obligations / monthly income, as a percentage.
  // Instalments are excluded by design. Income is the salary and other income
  // the user saved, otherwise the income recorded this month.
  const monthlyDebt = loans.reduce((s, l) => s + l.monthlyPayment, 0);
  const income = savedIncome ?? { salary: monthlyIncome, other: [] };
  const dsrIncome = countedIncome(income);
  const dsr = dsrIncome > 0 ? (monthlyDebt / dsrIncome) * 100 : null;
  // The DSR is masked like an amount when the eye is closed.
  const dsrText = hidden ? MASK : dsr == null ? "—" : `${Math.round(dsr)}%`;

  // DSR pie: how much of monthly income goes to loan obligations vs. what's
  // free. Only meaningful once income is known. Weights are clamped to 100%
  // so an over-leveraged (>100% DSR) case still renders a full ring.
  const dsrData =
    dsrIncome > 0
      ? [
          {
            label: "Debt obligations",
            val: monthlyDebt,
            pct: Math.min(100, Math.round((monthlyDebt / dsrIncome) * 100)),
            color: "var(--neg)",
          },
          {
            label: "Free income",
            val: Math.max(0, dsrIncome - monthlyDebt),
            pct: Math.max(0, 100 - Math.round((monthlyDebt / dsrIncome) * 100)),
            color: "var(--accent)",
          },
        ]
      : [];

  // The card's last line: how liquid assets moved since the latest record.
  const lastRecord = records?.[0];
  const sinceRecord = lastRecord ? pctChange(totals.liquid, liquidOf(lastRecord.lines)) : "";
  const historyLine = !records ? (
    "Net worth history"
  ) : !lastRecord ? (
    "Keep a record of your assets"
  ) : lastRecord.date >= dayjs().format("YYYY-MM-DD") || !sinceRecord ? (
    `Last record ${dayjs(lastRecord.date).format("D MMM YYYY")}`
  ) : (
    <>
      Liquid assets{" "}
      <span style={{ fontWeight: 600, color: sinceRecord.startsWith("−") ? "var(--neg)" : "var(--pos)" }}>
        {sinceRecord}
      </span>{" "}
      since {dayjs(lastRecord.date).format("D MMM YYYY")}
    </>
  );

  // Line heights are fixed, so bigger desktop text leaves the card the same size.
  const heroLabel = {
    color: "var(--t3)",
    fontSize: isMobile ? 11.5 : 15,
    lineHeight: isMobile ? "17.25px" : "19.5px",
  };
  const heroAmount = {
    fontWeight: 600,
    marginTop: 3,
    ...(isMobile ? {} : { fontSize: "clamp(17px, 1.4vw, 20px)", lineHeight: "26px" }),
  };

  const heroCard = (
    <button
      type="button"
      className="panel worth-card"
      aria-label="Net worth, open history"
      onClick={() => navigate("/dashboard/net-worth")}
      style={{
        padding: isMobile ? "18px 20px" : "20px 24px",
        // Desktop: the widest box of the band; the four stats share the rest.
        width: isMobile ? "100%" : "max(320px, 42%)",
        flex: "0 0 auto",
      }}
    >
      <div
        style={{ color: "var(--t2)", fontSize: isMobile ? 13 : 15, lineHeight: "19.5px" }}
      >
        Net worth
      </div>
      <div
        style={{
          // Desktop: grows with the card, so long amounts still fit a narrow one.
          fontSize: isMobile ? 28 : "clamp(34px, 2.5vw, 36px)",
          lineHeight: isMobile ? undefined : "43.75px",
          fontWeight: 700,
          letterSpacing: "-0.02em",
          margin: "6px 0 14px",
          fontVariantNumeric: "tabular-nums",
          color: netWorth < 0 ? "var(--neg)" : "var(--t1)",
        }}
      >
        {skeleton ? (
          <Sk w="72%" h="0.8em" inline />
        ) : (
          <span className="fade-in">
            {netWorth < 0 ? "− " : ""}RM {fmt(Math.abs(netWorth))}
          </span>
        )}
      </div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "flex-start",
          gap: 12,
        }}
      >
        <div>
          <div style={heroLabel}>Assets</div>
          <div
            style={{
              color: "var(--pos)",
              ...heroAmount,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {skeleton ? <Sk w={92} h="0.9em" inline /> : <span className="fade-in">RM {fmt(totalAssets)}</span>}
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={heroLabel}>Liabilities</div>
          <div
            style={{
              color: "var(--neg)",
              ...heroAmount,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {skeleton ? <Sk w={92} h="0.9em" inline /> : <span className="fade-in">RM {fmt(totalLiabilities)}</span>}
          </div>
        </div>
      </div>
      <div
        style={{
          marginTop: 14,
          paddingTop: 12,
          borderTop: "1px solid var(--line-soft)",
          fontSize: isMobile ? 12.5 : 14,
          lineHeight: "18.75px",
          maxHeight: 31.75, // one line, with the padding and border
          overflow: "hidden",
          color: "var(--t2)",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {skeleton ? <Sk w="66%" h="0.9em" inline /> : <span className="fade-in">{historyLine}</span>}
      </div>
    </button>
  );

  // This month's transactions, already filtered to In or Out.
  const openMonth = (direction: "in" | "out") => navigate("/transactions", { state: { direction } });

  const ministats = (
    <div
      ref={kpi.ref}
      style={{ display: "flex", flexDirection: "column", gap: 14, flex: 1, minWidth: 0 }}
    >
      {/* Both rows grow, so the four boxes end level with the net worth card. */}
      <div style={{ display: "flex", gap: 14, flex: "1 0 auto" }}>
        <MiniStat
          icon={<ArrowUpOutlined />}
          label="Monthly Income"
          value={skeleton ? null : `RM ${fmt(monthlyIncome)}`}
          onClick={skeleton ? undefined : () => openMonth("in")}
          color="var(--pos)"
          fontSize={kpi.size}
        />
        <MiniStat
          icon={<ArrowDownOutlined />}
          label="Monthly Expenses"
          value={skeleton ? null : `RM ${fmt(monthlyExpense)}`}
          onClick={skeleton ? undefined : () => openMonth("out")}
          color="var(--neg)"
          fontSize={kpi.size}
        />
      </div>
      <div style={{ display: "flex", gap: 14, flex: "1 0 auto" }}>
        <MiniStat
          icon={<RiseOutlined />}
          label="Yearly gain"
          value={skeleton ? null : `${yearlyGain >= 0 ? "+ " : "− "}RM ${fmt(Math.abs(yearlyGain))}`}
          color={yearlyGain >= 0 ? "var(--pos)" : "var(--neg)"}
          fontSize={kpi.size}
        />
        <MiniStat
          icon={<ScaleIcon />}
          label="Debt service ratio"
          value={skeleton ? null : dsrText}
          onClick={skeleton || hidden ? undefined : openIncome}
          fontSize={kpi.size}
        />
      </div>
    </div>
  );

  return (
    <div>
      <div className="titlebar">
        <h1 className="h1" style={{ fontSize: isMobile ? 22 : 26 }}>
          Dashboard
          <DemoChip />
        </h1>
        <div className="titlebar-actions">
          <PrivacyToggle />
          {!isMobile && (
            <button className="btn-primary-emerald" onClick={openCreate}>
              <PlusOutlined />
              Add Account
            </button>
          )}
        </div>
      </div>

      {/* glance band */}
      <div
        style={{
          display: isMobile ? "flex" : "flex",
          flexDirection: isMobile ? "column" : "row",
          gap: 14,
          marginBottom: 16,
        }}
      >
        {heroCard}
        {ministats}
      </div>

      {/* Accounts / Allocation tab bar — same look as Categories: full-width on
          mobile, intrinsic-width on desktop. */}
      <div style={{ marginBottom: 16 }}>
        <div className="seg" style={isMobile ? { display: "flex" } : undefined}>
          {(["accounts", "allocation"] as const).map((t) => (
            <span
              key={t}
              className={tab === t ? "on" : ""}
              onClick={() => setTab(t)}
              style={{
                textTransform: "capitalize",
                ...(isMobile ? { flex: 1, textAlign: "center" } : {}),
              }}
            >
              {t}
            </span>
          ))}
        </div>
      </div>

      {/* tabbed list */}
      <div className="panel" style={{ overflow: "hidden", display: "flex", flexDirection: "column" }}>
        {skeleton ? (
          <Busy style={isMobile ? undefined : { display: "grid", gridTemplateColumns: "1fr 1fr" }}>
            <div>
              <SkGroups groups={[4, 3]} head="grp-head" />
            </div>
            {!isMobile && (
              <div style={{ borderLeft: "1px solid var(--line-soft)" }}>
                <SkGroups groups={[3, 2]} head="grp-head" />
              </div>
            )}
          </Busy>
        ) : tab === "accounts" ? (
          displayAccounts.length === 0 ? (
            <EmptyState emoji="bank">No accounts yet — add your first account</EmptyState>
          ) : (
            <div
              className="fade-in"
              style={
                isMobile
                  ? undefined
                  : { display: "grid", gridTemplateColumns: "1fr 1fr" }
              }
            >
              {[
                groups.filter((g) =>
                  ["banking", "investments", "owed", "nonliquid"].includes(g.id),
                ),
                groups.filter(
                  (g) => g.id === "loans" || g.id === "instalments",
                ),
              ].map((col, ci) => (
                <div
                  key={ci}
                  style={
                    !isMobile && ci === 1
                      ? { borderLeft: "1px solid var(--line-soft)" }
                      : undefined
                  }
                >
                  {col.map((g) => {
                    const neg = g.total < 0;
                    return (
                      <div key={g.id}>
                        <div
                          className="grp-head"
                          style={{ borderTop: "1px solid var(--line-soft)" }}
                        >
                          <span className="d">{g.title}</span>
                          <span
                            className="t"
                            style={{
                              color: neg ? "var(--neg)" : "var(--t1)",
                              fontVariantNumeric: "tabular-nums",
                            }}
                          >
                            {neg ? "− " : ""}RM {fmt(Math.abs(g.total))}
                          </span>
                        </div>
                        {g.accounts.map((a, i) => (
                          <AcctRow
                            key={a.id}
                            a={a}
                            onClick={() => onRowClick(a)}
                            showBorder={i < g.accounts.length - 1}
                          />
                        ))}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )
        ) : allocation.length === 0 && dsrData.length === 0 ? (
          <EmptyState emoji="bar_chart">No accounts yet</EmptyState>
        ) : (
          <div>
            {allocation.length > 0 && (
              <>
                <div className="grp-head" style={{ borderTop: "1px solid var(--line-soft)" }}>
                  <span className="d">Assets</span>
                </div>
                <AllocSection
                  data={allocation}
                  centerLabel="Total assets"
                  centerValue={totalAssets}
                  money={fmt}
                  isMobile={isMobile}
                />
              </>
            )}
            {dsrData.length > 0 && (
              <>
                <div className="grp-head" style={{ borderTop: "1px solid var(--line-soft)" }}>
                  <span className="d">Debt Service Ratio</span>
                </div>
                <AllocSection
                  data={dsrData}
                  centerLabel="DSR"
                  centerText={dsrText}
                  hidePct={hidden}
                  money={fmt}
                  isMobile={isMobile}
                />
              </>
            )}
          </div>
        )}
      </div>

      <AccountModal
        open={(onAccountPage || accountDialog) && !skeleton}
        editing={editing}
        onClose={closeAccount}
        onSubmit={handleSubmit}
        onDelete={editing ? handleDelete : undefined}
      />

      <DsrIncomeModal
        open={(onIncomePage || incomeDialog) && !skeleton}
        onClose={closeIncome}
        value={income}
        monthlyDebt={monthlyDebt}
        onSave={async (next) => {
          try {
            await api.put(`/settings/${DSR_INCOME_KEY}`, {
              value: JSON.stringify(next),
            });
            setSavedIncome(next);
            closeIncome();
            message.success("Saved");
          } catch (e: any) {
            message.error(e?.message ?? "Failed to save");
          }
        }}
      />
    </div>
  );
}
