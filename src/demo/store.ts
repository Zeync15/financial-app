// The demo's database: the same tables and columns as supabase/migrations,
// kept as plain rows in the visitor's browser (localStorage). Nothing here ever
// reaches Supabase. Written the first time the demo opens (seed.ts).
import { DEMO_DB_KEY } from "@/lib/demo";
import { seedDemo } from "./seed";

export type Row = Record<string, any>;
export type Tables = Record<string, Row[]>;

export const DEMO_USER_ID = "00000000-0000-4000-8000-000000000001";

export const TABLES = [
  "financial_account",
  "category",
  "transaction",
  "budget",
  "portfolio",
  "holding",
  "investment_flow",
  "loan",
  "loan_event",
  "instalment",
  "recurring_transaction",
  "retirement_plan",
  "retirement_dividend",
  "net_worth_record",
  "user_setting",
  "user_category_order",
] as const;

// Column defaults from the migrations (ids and timestamps are added in withDefaults).
const DEFAULTS: Record<string, Row> = {
  financial_account: { currency: "MYR", institution: null, balance: 0, is_active: true },
  category: { user_id: null, icon: null, color: null, parent_id: null, sort_order: 0, is_active: true },
  transaction: { category_id: null, description: null, notes: null, transfer_to_id: null },
  budget: { name: null, currency: "MYR", end_date: null },
  portfolio: { currency: "MYR" },
  holding: {
    name: null,
    color: null,
    current_price: null,
    price_updated_at: null,
    price_source: null,
    quote_symbol: null,
    day_change_pct: null,
  },
  investment_flow: { note: null },
  loan: { account_id: null, currency: "MYR", monthly_payment: null, extra_info: null, color: null, kind: null },
  loan_event: { note: null },
  instalment: { currency: "MYR", payment_day: null, account_id: null, category_id: null },
  recurring_transaction: {
    category_id: null,
    description: null,
    notes: null,
    end_date: null,
    is_active: true,
    source: "manual",
    instalment_id: null,
  },
  retirement_plan: {
    scheme: "epf",
    birth_date: null,
    contributing: true,
    monthly_salary: null,
    employee_rate: 11,
    employer_rate: 13,
    monthly_amount: null,
    own_rate: null,
    persaraan: null,
    sejahtera: null,
    fleksibel: null,
    balance_as_of: null,
  },
  retirement_dividend: { amount: null },
  net_worth_record: { invested: null, lines: [] },
  user_setting: { value: null },
  user_category_order: {},
};

// Tables whose key is not an `id` column.
const NO_ID = new Set(["retirement_plan", "user_setting", "user_category_order"]);

// Foreign keys: what happens to the child rows when a parent row is deleted.
export const FOREIGN_KEYS: { child: string; col: string; parent: string; onDelete: "cascade" | "restrict" }[] = [
  { child: "transaction", col: "account_id", parent: "financial_account", onDelete: "cascade" },
  { child: "transaction", col: "transfer_to_id", parent: "financial_account", onDelete: "restrict" },
  { child: "transaction", col: "category_id", parent: "category", onDelete: "restrict" },
  { child: "budget", col: "category_id", parent: "category", onDelete: "restrict" },
  { child: "holding", col: "portfolio_id", parent: "portfolio", onDelete: "cascade" },
  { child: "loan", col: "account_id", parent: "financial_account", onDelete: "restrict" },
  { child: "loan_event", col: "loan_id", parent: "loan", onDelete: "cascade" },
  { child: "instalment", col: "account_id", parent: "financial_account", onDelete: "restrict" },
  { child: "instalment", col: "category_id", parent: "category", onDelete: "restrict" },
  { child: "recurring_transaction", col: "account_id", parent: "financial_account", onDelete: "cascade" },
  { child: "recurring_transaction", col: "category_id", parent: "category", onDelete: "restrict" },
  { child: "recurring_transaction", col: "instalment_id", parent: "instalment", onDelete: "cascade" },
  { child: "retirement_plan", col: "account_id", parent: "financial_account", onDelete: "cascade" },
  { child: "retirement_dividend", col: "account_id", parent: "financial_account", onDelete: "cascade" },
  { child: "user_category_order", col: "category_id", parent: "category", onDelete: "cascade" },
];

export function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () => ((Math.random() * 16) | 0).toString(16));
}

// Strictly increasing timestamps, so rows made in the same millisecond keep
// the order they were made in (lists sort by created_at).
let lastStamp = 0;
export function stamp(): string {
  let t = Date.now();
  if (t <= lastStamp) t = lastStamp + 1;
  lastStamp = t;
  return new Date(t).toISOString();
}

export function withDefaults(table: string, row: Row): Row {
  const now = stamp();
  const base: Row = { ...(DEFAULTS[table] ?? {}) };
  if (!NO_ID.has(table)) base.id = newId();
  base.created_at = now;
  base.updated_at = now;
  return { ...base, ...row };
}

let db: Tables | null = null;

function load(): Tables | null {
  try {
    const raw = localStorage.getItem(DEMO_DB_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Tables;
    for (const t of TABLES) parsed[t] ??= [];
    return parsed;
  } catch {
    return null;
  }
}

export function getDb(): Tables {
  if (!db) {
    db = load();
    if (!db) {
      db = Object.fromEntries(TABLES.map((t) => [t, [] as Row[]])) as Tables;
      seedDemo(db);
      saveDb();
    }
  }
  return db;
}

export function saveDb() {
  if (!db) return;
  try {
    localStorage.setItem(DEMO_DB_KEY, JSON.stringify(db));
  } catch {
    // Storage blocked or full: the demo keeps working in memory for this visit.
  }
}
