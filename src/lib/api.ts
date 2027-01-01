// Supabase-backed data layer. Preserves the old REST-style api.get/post/put/delete
// surface so page components stay unchanged, but routes each call to supabase-js
// (direct table CRUD) or to a Postgres RPC (atomic balance mutations).
//
// All shapes returned here match what the old Hono API returned (camelCase keys,
// money as DECIMAL strings) so the UI needs no changes.
import { supabase, getUserId, isAuthError, refreshAuthSession } from "./supabase";
import {
  calculateSummary,
  calculateAmortization,
  getMonthsPaid,
  getInstalmentMonthsPaid,
  simulateReducingBalance,
  type LoanEvent,
} from "./loanCalculations";
import { firstOccurrenceOnOrAfter, lastOccurrenceForTerm } from "./recurrence";
import type { NetWorthLine, NetWorthRecord } from "./netWorth";

// ─── helpers ──────────────────────────────────────────────────────────────
function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

// Drop undefined keys so partial updates don't overwrite columns with null.
function clean<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
  return out as Partial<T>;
}

const nowIso = () => new Date().toISOString();
// Local calendar date as YYYY-MM-DD. Building this via toISOString() formats in
// UTC, which shifts the day for non-UTC timezones (e.g. in UTC+8 local midnight
// falls on the previous UTC day), so assemble it from local components instead.
const ymdLocal = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const today = () => ymdLocal(new Date());

type Body = Record<string, any>;

// ─── accounts ───────────────────────────────────────────────────────────────
const ACCOUNT_COLS = "id, name, type, currency, institution, balance, isActive:is_active, createdAt:created_at, updatedAt:updated_at";

async function listAccounts() {
  return unwrap(await supabase.from("financial_account").select(ACCOUNT_COLS).order("created_at"));
}
async function createAccount(b: Body) {
  const user_id = await getUserId();
  return unwrap(
    await supabase
      .from("financial_account")
      .insert({
        user_id,
        name: b.name,
        type: b.type,
        currency: b.currency || "MYR",
        institution: b.institution || null,
        balance: b.balance ?? "0",
      })
      .select(ACCOUNT_COLS)
      .single(),
  );
}
async function updateAccount(id: string, b: Body) {
  return unwrap(
    await supabase
      .from("financial_account")
      .update(
        clean({
          name: b.name,
          type: b.type,
          currency: b.currency,
          institution: b.institution,
          balance: b.balance,
          is_active: b.isActive,
          updated_at: nowIso(),
        }),
      )
      .eq("id", id)
      .select(ACCOUNT_COLS)
      .single(),
  );
}

// ─── categories ───────────────────────────────────────────────────────────
const CATEGORY_COLS =
  "id, userId:user_id, name, icon, color, type, parentId:parent_id, sortOrder:sort_order, isActive:is_active";

async function listCategories() {
  // RLS exposes own rows + system defaults (user_id IS NULL).
  // Merge per-user sort overrides from user_category_order.
  const [cats, overrides] = await Promise.all([
    supabase.from("category").select(CATEGORY_COLS).order("sort_order"),
    supabase.from("user_category_order").select("category_id, sort_order"),
  ]);
  const rows = unwrap(cats) as any[];
  const ov = unwrap(overrides) as { category_id: string; sort_order: number }[];
  const ovMap = new Map(ov.map((r) => [r.category_id, r.sort_order]));
  return rows
    .map((r) => ({ ...r, sortOrder: ovMap.get(r.id) ?? r.sortOrder }))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

async function reorderCategories(body: Body) {
  const user_id = await getUserId();
  const order = body.order as { id: string; sortOrder: number }[];
  if (!Array.isArray(order) || order.length === 0) return { success: true };
  const rows = order.map((o) => ({
    user_id,
    category_id: o.id,
    sort_order: o.sortOrder,
    updated_at: nowIso(),
  }));
  const { error } = await supabase
    .from("user_category_order")
    .upsert(rows, { onConflict: "user_id,category_id" });
  if (error) throw new Error(error.message);
  return { success: true };
}
async function createCategory(b: Body) {
  const user_id = await getUserId();
  return unwrap(
    await supabase
      .from("category")
      .insert({
        user_id,
        name: b.name,
        icon: b.icon || null,
        color: b.color || "#1677ff",
        type: b.type,
      })
      .select(CATEGORY_COLS)
      .single(),
  );
}
async function updateCategory(id: string, b: Body) {
  return unwrap(
    await supabase
      .from("category")
      .update(clean({ name: b.name, color: b.color, icon: b.icon, type: b.type }))
      .eq("id", id)
      .select(CATEGORY_COLS)
      .single(),
  );
}

// ─── transactions ───────────────────────────────────────────────────────────
async function listTransactions() {
  const rows = unwrap(
    await supabase
      .from("transaction")
      .select(
        `id, accountId:account_id, categoryId:category_id, type, amount,
         description, notes, date, transferToId:transfer_to_id, createdAt:created_at,
         category ( name, color, icon ),
         account:financial_account!transaction_account_id_fkey ( name )`,
      )
      .order("date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(200),
  ) as any[];

  return rows.map((r) => ({
    id: r.id,
    accountId: r.accountId,
    categoryId: r.categoryId,
    type: r.type,
    amount: r.amount,
    description: r.description,
    notes: r.notes,
    date: r.date,
    transferToId: r.transferToId,
    createdAt: r.createdAt,
    categoryName: r.category?.name ?? null,
    categoryColor: r.category?.color ?? null,
    categoryIcon: r.category?.icon ?? null,
    accountName: r.account?.name ?? null,
  }));
}
async function createTransaction(b: Body) {
  return unwrap(
    await supabase.rpc("create_transaction", {
      p_account_id: b.accountId,
      p_type: b.type,
      p_amount: b.amount,
      p_date: b.date,
      p_category_id: b.categoryId || null,
      p_description: b.description || null,
      p_notes: b.notes || null,
      p_transfer_to_id: b.transferToId || null,
    }),
  );
}
async function updateTransaction(id: string, b: Body) {
  return unwrap(
    await supabase.rpc("update_transaction", {
      p_id: id,
      p_account_id: b.accountId,
      p_type: b.type,
      p_amount: b.amount,
      p_date: b.date,
      p_category_id: b.categoryId || null,
      p_description: b.description || null,
      p_notes: b.notes || null,
      p_transfer_to_id: b.transferToId || null,
    }),
  );
}
async function deleteTransaction(id: string) {
  unwrap(await supabase.rpc("delete_transaction", { p_id: id }));
  return { success: true };
}

// ─── budgets ────────────────────────────────────────────────────────────────
function getPeriodRange(period: string, now: Date) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const day = now.getDay();
  if (period === "monthly") {
    return {
      periodStart: ymdLocal(new Date(year, month, 1)),
      periodEnd: ymdLocal(new Date(year, month + 1, 0)),
    };
  }
  if (period === "weekly") {
    const start = new Date(now);
    start.setDate(now.getDate() - day);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    return {
      periodStart: ymdLocal(start),
      periodEnd: ymdLocal(end),
    };
  }
  return { periodStart: `${year}-01-01`, periodEnd: `${year}-12-31` };
}

async function listBudgets() {
  const rows = unwrap(
    await supabase.from("budget").select(
      `id, categoryId:category_id, name, amount, currency, period,
         startDate:start_date, endDate:end_date,
         category ( name, color, icon )`,
    ),
  ) as any[];

  const now = new Date();
  return Promise.all(
    rows.map(async (b) => {
      const { periodStart, periodEnd } = getPeriodRange(b.period, now);
      const tx = unwrap(
        await supabase
          .from("transaction")
          .select("amount")
          .eq("category_id", b.categoryId)
          .eq("type", "expense")
          .gte("date", periodStart)
          .lte("date", periodEnd),
      ) as Array<{ amount: string }>;
      const spent = tx.reduce((s, t) => s + Number(t.amount), 0);
      return {
        id: b.id,
        categoryId: b.categoryId,
        name: b.name,
        amount: b.amount,
        currency: b.currency,
        period: b.period,
        startDate: b.startDate,
        endDate: b.endDate,
        categoryName: b.category?.name ?? null,
        categoryColor: b.category?.color ?? null,
        categoryIcon: b.category?.icon ?? null,
        spent: String(spent),
      };
    }),
  );
}
async function createBudget(b: Body) {
  const user_id = await getUserId();
  return unwrap(
    await supabase
      .from("budget")
      .insert({
        user_id,
        category_id: b.categoryId,
        name: b.name || null,
        amount: b.amount,
        currency: b.currency || "MYR",
        period: b.period,
        start_date: b.startDate || today(),
      })
      .select()
      .single(),
  );
}

// ─── portfolios + holdings ──────────────────────────────────────────────────
async function listPortfolios() {
  // Holdings come embedded in the same request (one round trip, not one per portfolio).
  const ps = unwrap(
    await supabase
      .from("portfolio")
      .select(
        `id, name, currency, createdAt:created_at,
         holdings:holding(id, portfolioId:portfolio_id, symbol, name, type, quantity,
           avgCostPrice:avg_cost_price, currency, color,
           currentPrice:current_price, priceUpdatedAt:price_updated_at,
           priceSource:price_source, quoteSymbol:quote_symbol, dayChangePct:day_change_pct)`,
      )
      .order("created_at"),
  ) as Array<{
    id: string;
    name: string;
    currency: string;
    holdings: Array<{ quantity: string; avgCostPrice: string; currentPrice: string | null; currency: string }>;
  }>;

  return ps.map((p) => {
    // Value at market price when known, else fall back to cost basis.
    const totalValue = p.holdings.reduce(
      (s, h) => s + Number(h.quantity) * Number(h.currentPrice ?? h.avgCostPrice),
      0,
    );
    return { id: p.id, name: p.name, currency: p.currency, holdings: p.holdings, totalValue };
  });
}
async function createPortfolio(b: Body) {
  const user_id = await getUserId();
  return unwrap(
    await supabase
      .from("portfolio")
      .insert({ user_id, name: b.name, currency: b.currency || "MYR" })
      .select()
      .single(),
  );
}
async function addHolding(portfolioId: string, b: Body) {
  const p = unwrap(await supabase.from("portfolio").select("currency").eq("id", portfolioId).single()) as {
    currency: string;
  };
  return unwrap(
    await supabase
      .from("holding")
      .insert({
        portfolio_id: portfolioId,
        symbol: String(b.symbol).toUpperCase(),
        name: b.name || null,
        type: b.type,
        quantity: b.quantity,
        avg_cost_price: b.avgCostPrice,
        currency: b.currency || p.currency,
        color: b.color ?? null,
        price_source: b.priceSource ?? null,
        quote_symbol: b.quoteSymbol ?? null,
        current_price: b.currentPrice ?? null,
        price_updated_at: b.priceUpdatedAt ?? null,
        day_change_pct: b.dayChangePct ?? null,
      })
      .select()
      .single(),
  );
}
async function updateHolding(portfolioId: string, holdingId: string, b: Body) {
  return unwrap(
    await supabase
      .from("holding")
      .update(
        clean({
          symbol: b.symbol ? String(b.symbol).toUpperCase() : undefined,
          name: b.name,
          type: b.type,
          quantity: b.quantity,
          avg_cost_price: b.avgCostPrice,
          currency: b.currency,
          color: b.color,
          current_price: b.currentPrice,
          price_updated_at: b.priceUpdatedAt,
          price_source: b.priceSource,
          quote_symbol: b.quoteSymbol,
          day_change_pct: b.dayChangePct,
          updated_at: nowIso(),
        }),
      )
      .eq("id", holdingId)
      .eq("portfolio_id", portfolioId)
      .select()
      .single(),
  );
}

// ─── investment deposits and withdrawals ────────────────────────────────────
const FLOW_COLS = "id, kind, amount, date:flow_date, note, createdAt:created_at";

async function listInvestmentFlows() {
  return unwrap(
    await supabase
      .from("investment_flow")
      .select(FLOW_COLS)
      .order("flow_date", { ascending: false })
      .order("created_at", { ascending: false }),
  );
}
async function createInvestmentFlow(b: Body) {
  const user_id = await getUserId();
  return unwrap(
    await supabase
      .from("investment_flow")
      .insert({ user_id, kind: b.kind, amount: b.amount, flow_date: b.date || today(), note: b.note || null })
      .select(FLOW_COLS)
      .single(),
  );
}
async function updateInvestmentFlow(id: string, b: Body) {
  return unwrap(
    await supabase
      .from("investment_flow")
      .update(
        clean({
          kind: b.kind,
          amount: b.amount,
          flow_date: b.date,
          note: b.note === undefined ? undefined : b.note || null,
          updated_at: nowIso(),
        }),
      )
      .eq("id", id)
      .select(FLOW_COLS)
      .single(),
  );
}

// ─── loans ────────────────────────────────────────────────────────────────
const LOAN_COLS =
  "id, name, principal, currency, interestRate:interest_rate, loanTermMonths:loan_term_months, startDate:start_date, paymentType:payment_type, monthlyPayment:monthly_payment, color, kind, createdAt:created_at";

const LOAN_EVENT_COLS =
  "id, loanId:loan_id, effectiveDate:effective_date, type, amount, note, createdAt:created_at";

async function listLoans() {
  // RLS limits loan_event rows to the user's own loans; fetch once (alongside
  // the loans, not after them) and group.
  const [loanRes, evRes] = await Promise.all([
    supabase.from("loan").select(LOAN_COLS).order("created_at"),
    supabase.from("loan_event").select(LOAN_EVENT_COLS).order("effective_date"),
  ]);
  const ls = unwrap(loanRes) as any[];
  const evs = unwrap(evRes) as any[];
  const evByLoan = new Map<string, LoanEvent[]>();
  for (const e of evs) {
    const arr = evByLoan.get(e.loanId) ?? [];
    arr.push({ effectiveDate: e.effectiveDate, type: e.type, amount: Number(e.amount) });
    evByLoan.set(e.loanId, arr);
  }
  return ls.map((l) => {
    const monthsPaid = getMonthsPaid(l.startDate);
    if (l.paymentType === "reducing_balance") {
      const sim = simulateReducingBalance(
        Number(l.principal),
        Number(l.interestRate),
        l.loanTermMonths,
        l.startDate,
        evByLoan.get(l.id) ?? [],
        monthsPaid,
      );
      return {
        ...l,
        monthlyPayment: sim.monthlyPayment,
        totalInterest: sim.totalInterest,
        remainingBalance: sim.remainingBalance,
        payoffMonths: sim.payoffMonths,
        monthsPaid,
      };
    }
    const s = calculateSummary(
      Number(l.principal),
      Number(l.interestRate),
      l.loanTermMonths,
      l.paymentType,
      monthsPaid,
    );
    return {
      ...l,
      monthlyPayment: s.monthlyPayment,
      totalInterest: s.totalInterest,
      remainingBalance: s.remainingBalance,
      payoffMonths: l.loanTermMonths,
      monthsPaid,
    };
  });
}
async function loanSchedule(id: string) {
  const l = unwrap(await supabase.from("loan").select(LOAN_COLS).eq("id", id).single()) as any;
  if (l.paymentType === "reducing_balance") {
    const evs = unwrap(
      await supabase
        .from("loan_event")
        .select(LOAN_EVENT_COLS)
        .eq("loan_id", id)
        .order("effective_date"),
    ) as any[];
    return simulateReducingBalance(
      Number(l.principal),
      Number(l.interestRate),
      l.loanTermMonths,
      l.startDate,
      evs.map((e) => ({ effectiveDate: e.effectiveDate, type: e.type, amount: Number(e.amount) })),
      getMonthsPaid(l.startDate),
    ).schedule;
  }
  return calculateAmortization(Number(l.principal), Number(l.interestRate), l.loanTermMonths, l.paymentType);
}
async function updateLoan(id: string, b: Body) {
  return unwrap(
    await supabase
      .from("loan")
      .update(
        clean({
          name: b.name,
          principal: b.principal,
          interest_rate: b.interestRate,
          loan_term_months: b.loanTermMonths,
          start_date: b.startDate,
          payment_type: b.paymentType,
          color: b.color,
          // "" clears the kind; left out keeps it.
          kind: b.kind === undefined ? undefined : b.kind || null,
          updated_at: nowIso(),
        }),
      )
      .eq("id", id)
      .select(LOAN_COLS)
      .single(),
  );
}
async function listLoanEvents(loanId: string) {
  return unwrap(
    await supabase
      .from("loan_event")
      .select(LOAN_EVENT_COLS)
      .eq("loan_id", loanId)
      .order("effective_date"),
  );
}
async function createLoanEvent(loanId: string, b: Body) {
  return unwrap(
    await supabase
      .from("loan_event")
      .insert({
        loan_id: loanId,
        effective_date: b.effectiveDate,
        type: b.type,
        amount: b.amount,
        note: b.note || null,
      })
      .select(LOAN_EVENT_COLS)
      .single(),
  );
}
async function createLoan(b: Body) {
  const user_id = await getUserId();
  return unwrap(
    await supabase
      .from("loan")
      .insert({
        user_id,
        name: b.name,
        principal: b.principal,
        currency: b.currency || "MYR",
        interest_rate: b.interestRate,
        loan_term_months: b.loanTermMonths,
        start_date: b.startDate,
        payment_type: b.paymentType,
        color: b.color ?? null,
        kind: b.kind || null,
      })
      .select()
      .single(),
  );
}

// ─── instalments ────────────────────────────────────────────────────────────
// Like loans but with no payment_type — always computed as flat-rate ("fixed").
const INSTALMENT_COLS =
  "id, name, principal, currency, interestRate:interest_rate, loanTermMonths:loan_term_months, startDate:start_date, paymentDay:payment_day, accountId:account_id, categoryId:category_id, createdAt:created_at";

async function listInstalments() {
  const rows = unwrap(
    await supabase.from("instalment").select(INSTALMENT_COLS).order("created_at"),
  ) as any[];
  return rows.map((l) => {
    const monthsPaid = getInstalmentMonthsPaid(
      l.startDate,
      l.paymentDay,
      l.loanTermMonths,
    );
    const s = calculateSummary(
      Number(l.principal),
      Number(l.interestRate),
      l.loanTermMonths,
      "fixed",
      monthsPaid,
    );
    return {
      ...l,
      monthlyPayment: s.monthlyPayment,
      totalInterest: s.totalInterest,
      remainingBalance: s.remainingBalance,
      monthsPaid,
    };
  });
}
async function instalmentSchedule(id: string) {
  const l = unwrap(
    await supabase.from("instalment").select(INSTALMENT_COLS).eq("id", id).single(),
  ) as any;
  return calculateAmortization(Number(l.principal), Number(l.interestRate), l.loanTermMonths, "fixed");
}
async function createInstalment(b: Body) {
  const user_id = await getUserId();
  const inst = unwrap(
    await supabase
      .from("instalment")
      .insert({
        user_id,
        name: b.name,
        principal: b.principal,
        currency: b.currency || "MYR",
        interest_rate: b.interestRate,
        loan_term_months: b.loanTermMonths,
        start_date: b.startDate,
        payment_day: b.paymentDay ?? null,
        account_id: b.accountId || null,
        category_id: b.categoryId || null,
      })
      .select()
      .single(),
  ) as any;

  // Wire the instalment into the recurring engine: it posts a monthly expense
  // (its computed flat-rate payment) from start_date until the term ends.
  if (b.accountId && b.paymentDay) {
    const term = Number(b.loanTermMonths);
    const { monthlyPayment } = calculateSummary(
      Number(b.principal),
      Number(b.interestRate),
      term,
      "fixed",
      0,
    );
    const dayOfMonth = Number(b.paymentDay);
    await supabase.from("recurring_transaction").insert({
      user_id,
      account_id: b.accountId,
      category_id: b.categoryId || null,
      type: "expense",
      amount: String(monthlyPayment),
      description: b.name,
      day_of_month: dayOfMonth,
      start_date: b.startDate,
      end_date: lastOccurrenceForTerm(b.startDate, dayOfMonth, term),
      next_run_date: firstOccurrenceOnOrAfter(b.startDate, dayOfMonth),
      source: "instalment",
      instalment_id: inst.id,
    });
  }
  return inst;
}

// ─── recurring transactions ─────────────────────────────────────────────────
async function listRecurring() {
  const rows = unwrap(
    await supabase
      .from("recurring_transaction")
      .select(
        `id, accountId:account_id, categoryId:category_id, type, amount,
         description, notes, dayOfMonth:day_of_month, startDate:start_date,
         endDate:end_date, nextRunDate:next_run_date, isActive:is_active,
         source, instalmentId:instalment_id, createdAt:created_at,
         category ( name, color, icon ),
         account:financial_account!recurring_transaction_account_id_fkey ( name )`,
      )
      .order("created_at", { ascending: false }),
  ) as any[];
  return rows.map((r) => ({
    id: r.id,
    accountId: r.accountId,
    categoryId: r.categoryId,
    type: r.type,
    amount: r.amount,
    description: r.description,
    notes: r.notes,
    dayOfMonth: r.dayOfMonth,
    startDate: r.startDate,
    endDate: r.endDate,
    nextRunDate: r.nextRunDate,
    isActive: r.isActive,
    source: r.source,
    instalmentId: r.instalmentId,
    categoryName: r.category?.name ?? null,
    categoryColor: r.category?.color ?? null,
    categoryIcon: r.category?.icon ?? null,
    accountName: r.account?.name ?? null,
  }));
}
async function createRecurring(b: Body) {
  const user_id = await getUserId();
  const dayOfMonth = Number(b.dayOfMonth);
  return unwrap(
    await supabase
      .from("recurring_transaction")
      .insert({
        user_id,
        account_id: b.accountId,
        category_id: b.categoryId || null,
        type: b.type,
        amount: b.amount,
        description: b.description || null,
        notes: b.notes || null,
        day_of_month: dayOfMonth,
        start_date: b.startDate,
        end_date: b.endDate || null,
        next_run_date: firstOccurrenceOnOrAfter(b.startDate, dayOfMonth),
        source: "manual",
      })
      .select()
      .single(),
  );
}
// Edits apply to future (unposted) occurrences only — already-posted months are
// independent transaction snapshots. Changing the pay day recomputes the cursor
// forward (from today) so it never re-posts or skips.
async function updateRecurring(id: string, b: Body) {
  const patch: Record<string, unknown> = clean({
    account_id: b.accountId,
    category_id: b.categoryId,
    type: b.type,
    amount: b.amount,
    description: b.description,
    notes: b.notes,
    day_of_month: b.dayOfMonth == null ? undefined : Number(b.dayOfMonth),
    end_date: b.endDate,
    is_active: b.isActive,
    updated_at: nowIso(),
  });
  if (b.dayOfMonth != null) {
    // Anchor the recomputed cursor at the later of today and the (unchanged)
    // start date so a future-dated series is never pulled earlier. ISO dates
    // compare lexicographically.
    const floor = b.startDate && b.startDate > today() ? b.startDate : today();
    patch.next_run_date = firstOccurrenceOnOrAfter(floor, Number(b.dayOfMonth));
  }
  return unwrap(
    await supabase.from("recurring_transaction").update(patch).eq("id", id).select().single(),
  );
}
async function runDueRecurring() {
  // Pass the device's local date: the DB's current_date is UTC, which would
  // hold back items due "today" until the UTC day catches up.
  const posted = unwrap(await supabase.rpc("run_due_recurring", { p_today: today() })) as number;
  return { posted };
}

// ─── dashboard ──────────────────────────────────────────────────────────────
// Cash flow only: this month's income and expenses, and the trailing-12-month
// net. Net worth is worked out on the Dashboard page from the accounts, loans,
// instalments and portfolios it already loads, so nothing is fetched twice.
async function getDashboardCashflow() {
  const now = new Date();
  const monthStart = ymdLocal(new Date(now.getFullYear(), now.getMonth(), 1));
  const monthEnd = ymdLocal(new Date(now.getFullYear(), now.getMonth() + 1, 0));
  // Trailing 12 months: from the same day one year ago through today.
  const ttmStart = ymdLocal(
    new Date(now.getFullYear() - 1, now.getMonth(), now.getDate() + 1),
  );
  const todayStr = ymdLocal(now);

  // Summed in the database: one round trip, and no 1,000-row cap.
  const { data, error } = await supabase
    .rpc("dashboard_cashflow", {
      p_month_start: monthStart,
      p_month_end: monthEnd,
      p_ttm_start: ttmStart,
      p_today: todayStr,
    })
    .single();
  if (!error && data) {
    const r = data as { month_income: string; month_expense: string; ttm_income: string; ttm_expense: string };
    return {
      monthlyIncome: Number(r.month_income),
      monthlyExpense: Number(r.month_expense),
      // Actual net over the trailing 12 months (income − expenses).
      yearlyGain: Number(r.ttm_income) - Number(r.ttm_expense),
    };
  }
  // Until the function is deployed (PGRST202): one query, summed here.
  if (error && error.code !== "PGRST202") throw new Error(error.message);
  const rows = unwrap(
    await supabase
      .from("transaction")
      .select("type, amount, date")
      .in("type", ["income", "expense"])
      .gte("date", ttmStart)
      .lte("date", monthEnd),
  ) as Array<{ type: "income" | "expense"; amount: string; date: string }>;
  let monthlyIncome = 0;
  let monthlyExpense = 0;
  let yearlyGain = 0;
  for (const t of rows) {
    const n = Number(t.amount);
    const income = t.type === "income";
    if (t.date >= monthStart) {
      if (income) monthlyIncome += n;
      else monthlyExpense += n;
    }
    if (t.date <= todayStr) yearlyGain += income ? n : -n;
  }
  return { monthlyIncome, monthlyExpense, yearlyGain };
}

// ─── retirement (EPF / PRS) ────────────────────────────────────────────────
// Accounts of type 'retirement', each with its details (retirement_plan, one
// row per account, may be missing) and its dividend history. Saving goes
// through save_retirement_account so the details and a new balance land together.
const RETIREMENT_PLAN_COLS =
  "accountId:account_id, scheme, birthDate:birth_date, contributing, monthlySalary:monthly_salary, employeeRate:employee_rate, employerRate:employer_rate, monthlyAmount:monthly_amount, ownRate:own_rate, persaraan, sejahtera, fleksibel, balanceAsOf:balance_as_of";
const RETIREMENT_DIVIDEND_COLS = "id, accountId:account_id, year, rate, amount";

async function listRetirement() {
  const [accounts, plans, dividends] = await Promise.all([
    supabase
      .from("financial_account")
      .select("id, name, currency, balance, updatedAt:updated_at, createdAt:created_at")
      .eq("type", "retirement")
      .eq("is_active", true)
      .order("created_at"),
    supabase.from("retirement_plan").select(RETIREMENT_PLAN_COLS),
    supabase.from("retirement_dividend").select(RETIREMENT_DIVIDEND_COLS).order("year", { ascending: false }),
  ]);
  const accs = unwrap(accounts) as Array<Record<string, any>>;
  const planRows = unwrap(plans) as Array<Record<string, any>>;
  const divRows = unwrap(dividends) as Array<Record<string, any>>;
  return accs.map((a) => ({
    ...a,
    plan: planRows.find((p) => p.accountId === a.id) ?? null,
    dividends: divRows.filter((d) => d.accountId === a.id),
  }));
}

async function saveRetirement(b: Body) {
  const { data, error } = await supabase.rpc("save_retirement_account", {
    p_account_id: b.accountId ?? null,
    p_name: b.name ?? null,
    p_balance: b.balance ?? null,
    p_balance_as_of: b.balanceAsOf || null,
    p_plan: b.plan ?? {},
  });
  if (error) throw new Error(error.message);
  return { id: data as string };
}

async function saveRetirementDividend(accountId: string, b: Body) {
  const user_id = await getUserId();
  const row = {
    user_id,
    account_id: accountId,
    year: Number(b.year),
    rate: b.rate,
    amount: b.amount === "" || b.amount == null ? null : b.amount,
  };
  // Editing a row may move it to another year: update by id, else upsert on the year.
  if (b.id) {
    return unwrap(
      await supabase.from("retirement_dividend").update(row).eq("id", b.id).select(RETIREMENT_DIVIDEND_COLS).single(),
    );
  }
  return unwrap(
    await supabase
      .from("retirement_dividend")
      .upsert(row, { onConflict: "account_id,year" })
      .select(RETIREMENT_DIVIDEND_COLS)
      .single(),
  );
}

// ─── net worth records ──────────────────────────────────────────────────────
// A dated, frozen copy of what the user owned and owed (lib/netWorth.ts). The
// whole record is one row, so a save needs no RPC.
const NET_WORTH_COLS = "id, date:record_date, invested, lines";

const toNetWorthRecord = (r: any): NetWorthRecord => ({
  id: r.id,
  date: r.date,
  invested: r.invested == null ? null : Number(r.invested),
  lines: (r.lines as NetWorthLine[]).map((l) => ({ ...l, amount: Number(l.amount) })),
});

async function listNetWorthRecords() {
  const rows = unwrap(
    await supabase.from("net_worth_record").select(NET_WORTH_COLS).order("record_date", { ascending: false }),
  ) as any[];
  return rows.map(toNetWorthRecord);
}

async function saveNetWorthRecord(id: string | undefined, b: Body) {
  const row = { record_date: b.date, invested: b.invested ?? null, lines: b.lines };
  const res = id
    ? await supabase
        .from("net_worth_record")
        .update({ ...row, updated_at: nowIso() })
        .eq("id", id)
        .select(NET_WORTH_COLS)
        .single()
    : await supabase
        .from("net_worth_record")
        .insert({ ...row, user_id: await getUserId() })
        .select(NET_WORTH_COLS)
        .single();
  // One record a day: another tab or phone got there first.
  if (res.error?.code === "23505") throw new Error("You already have a record for that date.");
  return toNetWorthRecord(unwrap(res as any));
}

// ─── user settings (key/value) ─────────────────────────────────────────────
async function listSettings(): Promise<Record<string, string>> {
  const rows = unwrap(
    await supabase.from("user_setting").select("key, value"),
  ) as Array<{ key: string; value: string | null }>;
  const out: Record<string, string> = {};
  for (const r of rows) if (r.value != null) out[r.key] = r.value;
  return out;
}

async function upsertSetting(key: string, body: Body) {
  const user_id = await getUserId();
  const value = body.value == null ? null : String(body.value);
  const { error } = await supabase
    .from("user_setting")
    .upsert(
      { user_id, key, value, updated_at: nowIso() },
      { onConflict: "user_id,key" },
    );
  if (error) throw new Error(error.message);
  return { success: true };
}

// ─── generic delete by id ─────────────────────────────────────────────────
async function deleteRow(table: string, id: string) {
  const { error } = await supabase.from(table).delete().eq("id", id);
  if (error) throw new Error(error.message);
  return { success: true };
}
async function deleteHolding(portfolioId: string, holdingId: string) {
  const { error } = await supabase.from("holding").delete().eq("id", holdingId).eq("portfolio_id", portfolioId);
  if (error) throw new Error(error.message);
  return { success: true };
}

// ─── router ─────────────────────────────────────────────────────────────────
async function route(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: Body): Promise<unknown> {
  const [, resource, p1, p2, p3] = path.split("?")[0]!.split("/");

  switch (resource) {
    case "dashboard":
      return getDashboardCashflow();

    case "accounts":
      if (method === "GET") return listAccounts();
      if (method === "POST") return createAccount(body!);
      if (method === "PUT") return updateAccount(p1!, body!);
      if (method === "DELETE") return deleteRow("financial_account", p1!);
      break;

    case "categories":
      if (method === "GET") return listCategories();
      if (method === "POST") return createCategory(body!);
      if (method === "PUT") {
        if (p1 === "reorder") return reorderCategories(body!);
        return updateCategory(p1!, body!);
      }
      if (method === "DELETE") return deleteRow("category", p1!);
      break;

    case "transactions":
      if (method === "GET") return listTransactions();
      if (method === "POST") return createTransaction(body!);
      if (method === "PUT") return updateTransaction(p1!, body!);
      if (method === "DELETE") return deleteTransaction(p1!);
      break;

    case "budgets":
      if (method === "GET") return listBudgets();
      if (method === "POST") return createBudget(body!);
      if (method === "DELETE") return deleteRow("budget", p1!);
      break;

    case "loans":
      if (method === "GET") {
        if (p1 && p2 === "schedule") return loanSchedule(p1);
        if (p1 && p2 === "events") return listLoanEvents(p1);
        return listLoans();
      }
      if (method === "POST") {
        if (p1 && p2 === "events") return createLoanEvent(p1, body!);
        return createLoan(body!);
      }
      if (method === "PUT") return updateLoan(p1!, body!);
      if (method === "DELETE") {
        if (p2 === "events") return deleteRow("loan_event", p3!);
        return deleteRow("loan", p1!);
      }
      break;

    case "instalments":
      if (method === "GET") return p1 && p2 === "schedule" ? instalmentSchedule(p1) : listInstalments();
      if (method === "POST") return createInstalment(body!);
      if (method === "DELETE") return deleteRow("instalment", p1!);
      break;

    case "recurring-transactions":
      if (method === "GET") return listRecurring();
      if (method === "POST") return p1 === "run" ? runDueRecurring() : createRecurring(body!);
      if (method === "PUT") return updateRecurring(p1!, body!);
      if (method === "DELETE") return deleteRow("recurring_transaction", p1!);
      break;

    case "portfolios":
      if (method === "GET") return listPortfolios();
      if (method === "POST" && p2 === "holdings") return addHolding(p1!, body!);
      if (method === "POST") return createPortfolio(body!);
      if (method === "PUT" && p2 === "holdings") return updateHolding(p1!, p3!, body!);
      if (method === "DELETE" && p2 === "holdings") return deleteHolding(p1!, p3!);
      if (method === "DELETE") return deleteRow("portfolio", p1!);
      break;

    case "investment-flows":
      // Deposits into / withdrawals from investing, in RM.
      if (method === "GET") return listInvestmentFlows();
      if (method === "POST") return createInvestmentFlow(body!);
      if (method === "PUT") return updateInvestmentFlow(p1!, body!);
      if (method === "DELETE") return deleteRow("investment_flow", p1!);
      break;

    case "retirement":
      // GET    /retirement                          -> accounts with plan + dividends
      // POST   /retirement                          -> save details (+ balance); creates the account when no accountId
      // POST   /retirement/:accountId/dividends     -> add or edit a year
      // DELETE /retirement/:accountId/dividends/:id -> remove a year
      if (method === "GET") return listRetirement();
      if (method === "POST" && p1 && p2 === "dividends") return saveRetirementDividend(p1, body!);
      if (method === "POST") return saveRetirement(body!);
      if (method === "DELETE" && p2 === "dividends") return deleteRow("retirement_dividend", p3!);
      break;

    case "net-worth-records":
      if (method === "GET") return listNetWorthRecords();
      if (method === "POST" || method === "PUT") return saveNetWorthRecord(p1, body!);
      if (method === "DELETE") return deleteRow("net_worth_record", p1!);
      break;

    case "settings":
      // GET /settings        -> { [key]: value }
      // PUT /settings/:key   -> upsert { value: string }
      if (method === "GET") return listSettings();
      if (method === "PUT") return upsertSetting(p1!, body!);
      break;
  }
  throw new Error(`Unhandled API route: ${method} ${path}`);
}

// On a cold start the first fetches can race the token refresh and come back
// "JWT expired". Refresh once and replay — a request rejected for a bad JWT never
// reached the database, so the replay is safe for writes too.
async function routeWithAuthRetry(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: Body,
): Promise<unknown> {
  try {
    return await route(method, path, body);
  } catch (err) {
    if (!isAuthError(err)) throw err;
    if (!(await refreshAuthSession())) {
      // Really signed out; the router is already heading to /login.
      throw new Error("Your session expired. Please sign in again.");
    }
    return await route(method, path, body);
  }
}

// ─── read cache ─────────────────────────────────────────────────────────────
// The last result of every GET, kept in memory for this tab. Pages start from
// it (`api.peek`), so a page opened again shows its data at once and refreshes
// behind it, and a prefetch (lib/prefetch.ts) lets a page open already filled.
// A GET that is FRESH_MS old or less, with no write since, is answered from
// here without a round trip; two GETs of one path at once share one request.
// Any write makes every entry stale (still shown, always refetched).
const FRESH_MS = 15_000;
const cache = new Map<string, { data: unknown; at: number }>();
const inflight = new Map<string, Promise<unknown>>();
let writes = 0;

function markAllStale() {
  writes++;
  inflight.clear();
  for (const entry of cache.values()) entry.at = 0;
}

function cachedGet(path: string): Promise<unknown> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < FRESH_MS) return Promise.resolve(hit.data);
  const running = inflight.get(path);
  if (running) return running;
  const startedAt = writes;
  const p = routeWithAuthRetry("GET", path)
    .then((data) => {
      // A write that landed meanwhile may not be in this answer: keep it, stale.
      cache.set(path, { data, at: startedAt === writes ? Date.now() : 0 });
      return data;
    })
    .finally(() => {
      if (inflight.get(path) === p) inflight.delete(path);
    });
  inflight.set(path, p);
  return p;
}

async function write(method: "POST" | "PUT" | "DELETE", path: string, body?: Body) {
  markAllStale();
  try {
    return await routeWithAuthRetry(method, path, body);
  } finally {
    markAllStale();
  }
}

// Another person's data must never show after a sign-out on a shared device.
supabase.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_OUT") {
    cache.clear();
    inflight.clear();
    writes++;
  }
});

export const api = {
  get: <T>(path: string) => cachedGet(path) as Promise<T>,
  /** The last result of `get(path)` in this tab, however old, without a request. */
  peek: <T>(path: string) => cache.get(path)?.data as T | undefined,
  post: <T>(path: string, body: unknown) => write("POST", path, body as Body) as Promise<T>,
  put: <T>(path: string, body: unknown) => write("PUT", path, body as Body) as Promise<T>,
  delete: <T>(path: string) => write("DELETE", path) as Promise<T>,
};
