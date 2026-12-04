// Browser copies of the Postgres functions the app calls through supabase.rpc().
// Each mirrors its SQL in supabase/migrations; when one of those functions
// changes, change its copy here too:
//   create_transaction, update_transaction, delete_transaction  20260616120003_functions.sql
//   run_due_recurring                                           20261201120000_recurring_local_date.sql
//   dashboard_cashflow                                          20261201130000_dashboard_cashflow.sql
//   save_retirement_account                                     20261125140000_retirement.sql
import { DEMO_USER_ID, stamp, withDefaults, type Row, type Tables } from "./store";

type Args = Record<string, any>;

class RpcError extends Error {
  constructor(message: string, public code = "P0001") {
    super(message);
  }
}

const num = (v: unknown) => Number(v ?? 0);

function account(db: Tables, id: string | null | undefined): Row | undefined {
  return id ? db.financial_account!.find((a) => a.id === id) : undefined;
}

function moveBalance(db: Tables, id: string | null | undefined, delta: number) {
  const a = account(db, id);
  if (!a) return;
  a.balance = Math.round((num(a.balance) + delta) * 10000) / 10000;
  a.updated_at = stamp();
}

// The change a transaction makes to its own account (a transfer leaves it, like an expense).
const ownChange = (type: string, amount: number) => (type === "income" ? amount : -amount);

function checkAccounts(db: Tables, a: Args) {
  if (!account(db, a.p_account_id)) throw new RpcError("Account not found", "P0002");
  if (a.p_type === "transfer" && a.p_transfer_to_id && !account(db, a.p_transfer_to_id)) {
    throw new RpcError("Transfer destination not found", "P0002");
  }
}

export function createTransaction(db: Tables, a: Args): Row {
  checkAccounts(db, a);
  const amount = num(a.p_amount);
  const tx = withDefaults("transaction", {
    account_id: a.p_account_id,
    category_id: a.p_category_id ?? null,
    type: a.p_type,
    amount,
    description: a.p_description ?? null,
    notes: a.p_notes ?? null,
    date: a.p_date,
    transfer_to_id: a.p_transfer_to_id ?? null,
  });
  db.transaction!.push(tx);
  moveBalance(db, a.p_account_id, ownChange(a.p_type, amount));
  if (a.p_type === "transfer" && a.p_transfer_to_id) moveBalance(db, a.p_transfer_to_id, amount);
  return tx;
}

function undo(db: Tables, old: Row) {
  moveBalance(db, old.account_id, -ownChange(old.type, num(old.amount)));
  if (old.type === "transfer" && old.transfer_to_id) moveBalance(db, old.transfer_to_id, -num(old.amount));
}

function updateTransaction(db: Tables, a: Args): Row {
  const old = db.transaction!.find((t) => t.id === a.p_id);
  if (!old) throw new RpcError("Not found", "P0002");
  checkAccounts(db, a);
  undo(db, old);
  const amount = num(a.p_amount);
  moveBalance(db, a.p_account_id, ownChange(a.p_type, amount));
  if (a.p_type === "transfer" && a.p_transfer_to_id) moveBalance(db, a.p_transfer_to_id, amount);
  Object.assign(old, {
    account_id: a.p_account_id,
    category_id: a.p_category_id ?? null,
    type: a.p_type,
    amount,
    description: a.p_description ?? null,
    notes: a.p_notes ?? null,
    date: a.p_date,
    transfer_to_id: a.p_transfer_to_id ?? null,
    updated_at: stamp(),
  });
  return old;
}

function deleteTransaction(db: Tables, a: Args): null {
  const i = db.transaction!.findIndex((t) => t.id === a.p_id);
  if (i < 0) throw new RpcError("Not found", "P0002");
  undo(db, db.transaction![i]!);
  db.transaction!.splice(i, 1);
  return null;
}

// recurring_occurrence(month_anchor, dom): day `dom` of the anchor's month, clamped to its length.
function occurrence(year: number, monthIdx: number, dom: number): string {
  const last = new Date(year, monthIdx + 1, 0).getDate();
  const d = new Date(year, monthIdx, Math.min(dom, last));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number) as [number, number, number];
  const t = new Date(y, m - 1, d + n);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
}

export function runDueRecurring(db: Tables, a: Args): number {
  const current = localToday();
  // least(p_today, current_date + 1), as the SQL allows a device a day ahead of UTC.
  const cap = addDays(current, 1);
  const today: string = a.p_today ? (a.p_today < cap ? a.p_today : cap) : current;
  let posted = 0;
  for (const r of db.recurring_transaction!) {
    if (r.user_id !== DEMO_USER_ID || !r.is_active) continue;
    let next: string = r.next_run_date;
    while (next <= today && (!r.end_date || next <= r.end_date)) {
      createTransaction(db, {
        p_account_id: r.account_id,
        p_type: r.type,
        p_amount: r.amount,
        p_date: next,
        p_category_id: r.category_id,
        p_description: r.description,
        p_notes: r.notes,
        p_transfer_to_id: null,
      });
      posted++;
      const [y, m] = next.split("-").map(Number) as [number, number];
      next = occurrence(y, m, Number(r.day_of_month)); // m is 1-based: the month after
    }
    if (next !== r.next_run_date) {
      r.next_run_date = next;
      r.updated_at = stamp();
    }
  }
  return posted;
}

function dashboardCashflow(db: Tables, a: Args) {
  let monthIncome = 0;
  let monthExpense = 0;
  let ttmIncome = 0;
  let ttmExpense = 0;
  for (const t of db.transaction!) {
    if (t.type !== "income" && t.type !== "expense") continue;
    const n = num(t.amount);
    const income = t.type === "income";
    if (t.date >= a.p_month_start && t.date <= a.p_month_end) {
      if (income) monthIncome += n;
      else monthExpense += n;
    }
    if (t.date >= a.p_ttm_start && t.date <= a.p_today) {
      if (income) ttmIncome += n;
      else ttmExpense += n;
    }
  }
  return [{ month_income: monthIncome, month_expense: monthExpense, ttm_income: ttmIncome, ttm_expense: ttmExpense }];
}

// nullif(text, '')::numeric
const numOrNull = (v: unknown) => (v === undefined || v === null || v === "" ? null : Number(v));

function saveRetirementAccount(db: Tables, a: Args): string {
  const p: Args = a.p_plan ?? {};
  let id: string | null = a.p_account_id ?? null;
  const balance = a.p_balance === null || a.p_balance === undefined || a.p_balance === "" ? null : num(a.p_balance);
  if (!id) {
    const name = String(a.p_name ?? "").trim();
    if (!name) throw new RpcError("Name is required");
    const acc = withDefaults("financial_account", {
      user_id: DEMO_USER_ID,
      name,
      type: "retirement",
      currency: "MYR",
      balance: balance ?? 0,
    });
    db.financial_account!.push(acc);
    id = acc.id as string;
  } else {
    const acc = db.financial_account!.find((x) => x.id === id && x.type === "retirement");
    if (!acc) throw new RpcError("Retirement account not found", "P0002");
    if (balance !== null) {
      acc.balance = balance;
      acc.updated_at = stamp();
    }
  }
  const values: Row = {
    scheme: p.scheme ?? "epf",
    birth_date: p.birthDate ? p.birthDate : null,
    contributing: p.contributing === undefined || p.contributing === null ? true : Boolean(p.contributing),
    monthly_salary: numOrNull(p.monthlySalary),
    employee_rate: numOrNull(p.employeeRate) ?? 11,
    employer_rate: numOrNull(p.employerRate) ?? 13,
    monthly_amount: numOrNull(p.monthlyAmount),
    own_rate: numOrNull(p.ownRate),
    persaraan: numOrNull(p.persaraan),
    sejahtera: numOrNull(p.sejahtera),
    fleksibel: numOrNull(p.fleksibel),
    updated_at: stamp(),
  };
  const asOf = balance !== null ? a.p_balance_as_of || localToday() : null;
  const existing = db.retirement_plan!.find((r) => r.account_id === id);
  if (existing) {
    Object.assign(existing, values, { balance_as_of: asOf ?? existing.balance_as_of });
  } else {
    db.retirement_plan!.push(
      withDefaults("retirement_plan", { account_id: id, user_id: DEMO_USER_ID, ...values, balance_as_of: asOf }),
    );
  }
  return id;
}

export const RPCS: Record<string, (db: Tables, args: Args) => unknown> = {
  create_transaction: createTransaction,
  update_transaction: updateTransaction,
  delete_transaction: deleteTransaction,
  run_due_recurring: runDueRecurring,
  dashboard_cashflow: dashboardCashflow,
  save_retirement_account: saveRetirementAccount,
};
