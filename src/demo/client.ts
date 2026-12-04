// A stand-in for the supabase-js client in the demo build. It answers the calls
// src/lib/api.ts makes (from().select/insert/update/upsert/delete with
// eq/in/gte/lte/order/limit/single, rpc(), and auth) from the tables in
// store.ts, so api.ts and every page run unchanged.
import { FOREIGN_KEYS, DEMO_USER_ID, getDb, saveDb, stamp, withDefaults, type Row, type Tables } from "./store";
import { RPCS } from "./rpc";

type PgError = { message: string; code?: string };
type Result = { data: any; error: PgError | null };

class QueryError extends Error {
  constructor(message: string, public code?: string) {
    super(message);
  }
}

// ─── select strings ───────────────────────────────────────────────────────────
// "id, isActive:is_active, category ( name, color ), account:financial_account!transaction_account_id_fkey ( name )"
type Item =
  | { kind: "star" }
  | { kind: "col"; alias: string; name: string }
  | { kind: "rel"; alias: string; table: string; hint: string | null; items: Item[] };

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out.map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
}

const parsed = new Map<string, Item[]>();
function parseSelect(cols: string): Item[] {
  const hit = parsed.get(cols);
  if (hit) return hit;
  const items = splitTop(cols).map((part): Item => {
    if (part === "*") return { kind: "star" };
    const open = part.indexOf("(");
    if (open >= 0) {
      const head = part.slice(0, open).trim();
      const inner = part.slice(open + 1, part.lastIndexOf(")"));
      const [aliasPart, rest] = head.includes(":") ? head.split(":") : [null, head];
      const [table, hint] = rest!.split("!") as [string, string | undefined];
      return { kind: "rel", alias: (aliasPart ?? table).trim(), table: table.trim(), hint: hint?.trim() ?? null, items: parseSelect(inner) };
    }
    const [a, b] = part.split(":");
    return b ? { kind: "col", alias: a!.trim(), name: b.trim() } : { kind: "col", alias: a!.trim(), name: a!.trim() };
  });
  parsed.set(cols, items);
  return items;
}

function project(db: Tables, table: string, row: Row, items: Item[]): Row {
  const out: Row = {};
  for (const it of items) {
    if (it.kind === "star") Object.assign(out, row);
    else if (it.kind === "col") out[it.alias] = row[it.name] ?? null;
    else out[it.alias] = embed(db, table, row, it);
  }
  return out;
}

// A related row (many-to-one, via a foreign key column) or rows (one-to-many).
function embed(db: Tables, table: string, row: Row, it: Extract<Item, { kind: "rel" }>) {
  const rel = db[it.table] ?? [];
  let col: string | null = null;
  if (it.hint) {
    // e.g. transaction_account_id_fkey on table "transaction" → account_id
    const m = it.hint.match(new RegExp(`^${table}_(.+)_fkey$`));
    if (m) col = m[1]!;
  }
  if (!col && `${it.table}_id` in row) col = `${it.table}_id`;
  if (col) {
    const target = rel.find((r) => r.id === row[col!]);
    return target ? project(db, it.table, target, it.items) : null;
  }
  return rel.filter((r) => r[`${table}_id`] === row.id).map((r) => project(db, it.table, r, it.items));
}

// ─── query builder ────────────────────────────────────────────────────────────
type Filter = { col: string; op: "eq" | "in" | "gte" | "lte"; val: any };

const same = (a: unknown, b: unknown) => a === b || (a != null && b != null && String(a) === String(b));

function compare(a: unknown, b: unknown): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1; // nulls last
  if (b == null) return -1;
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}

class Query implements PromiseLike<Result> {
  private op: "select" | "insert" | "update" | "upsert" | "delete" = "select";
  private cols: string | null = null;
  private filters: Filter[] = [];
  private orders: { col: string; asc: boolean }[] = [];
  private max: number | null = null;
  private one = false;
  private payload: any = null;
  private conflict: string[] = [];

  constructor(private table: string) {}

  select(cols = "*") {
    this.cols = cols;
    return this;
  }
  insert(values: Row | Row[]) {
    this.op = "insert";
    this.payload = values;
    return this;
  }
  update(values: Row) {
    this.op = "update";
    this.payload = values;
    return this;
  }
  upsert(values: Row | Row[], opts?: { onConflict?: string }) {
    this.op = "upsert";
    this.payload = values;
    this.conflict = (opts?.onConflict ?? "id").split(",").map((s) => s.trim());
    return this;
  }
  delete() {
    this.op = "delete";
    return this;
  }
  eq(col: string, val: unknown) {
    this.filters.push({ col, op: "eq", val });
    return this;
  }
  in(col: string, val: unknown[]) {
    this.filters.push({ col, op: "in", val });
    return this;
  }
  gte(col: string, val: unknown) {
    this.filters.push({ col, op: "gte", val });
    return this;
  }
  lte(col: string, val: unknown) {
    this.filters.push({ col, op: "lte", val });
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orders.push({ col, asc: opts?.ascending ?? true });
    return this;
  }
  limit(n: number) {
    this.max = n;
    return this;
  }
  single() {
    this.one = true;
    return this;
  }

  then<A = Result, B = never>(
    onfulfilled?: ((value: Result) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: any) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve()
      .then(() => this.run())
      .then(onfulfilled, onrejected);
  }

  private matches(row: Row) {
    return this.filters.every((f) => {
      const v = row[f.col];
      if (f.op === "eq") return same(v, f.val);
      if (f.op === "in") return (f.val as unknown[]).some((x) => same(v, x));
      if (f.op === "gte") return compare(v, f.val) >= 0 && v != null;
      return compare(v, f.val) <= 0 && v != null;
    });
  }

  private shape(db: Tables, rows: Row[]): Result {
    if (this.cols === null) {
      if (this.one) throw new QueryError("JSON object requested, multiple (or no) rows returned", "PGRST116");
      return { data: null, error: null };
    }
    const items = parseSelect(this.cols);
    const out = rows.map((r) => project(db, this.table, r, items));
    if (this.one) {
      if (out.length !== 1) throw new QueryError("JSON object requested, multiple (or no) rows returned", "PGRST116");
      return { data: out[0], error: null };
    }
    return { data: out, error: null };
  }

  private run(): Result {
    try {
      const db = getDb();
      const rows = db[this.table];
      if (!rows) throw new QueryError(`relation "public.${this.table}" does not exist`, "42P01");
      const result = this.exec(db, rows);
      if (this.op !== "select") saveDb();
      return result;
    } catch (e) {
      const err = e as QueryError;
      return { data: null, error: { message: err.message, code: err.code } };
    }
  }

  private exec(db: Tables, rows: Row[]): Result {
    switch (this.op) {
      case "select": {
        let out = rows.filter((r) => this.matches(r));
        if (this.orders.length) {
          out = [...out].sort((a, b) => {
            for (const o of this.orders) {
              const c = compare(a[o.col], b[o.col]);
              if (c) return o.asc ? c : -c;
            }
            return 0;
          });
        }
        if (this.max !== null) out = out.slice(0, this.max);
        return this.shape(db, out);
      }
      case "insert": {
        const list = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Row[];
        const made = list.map((r) => withDefaults(this.table, r));
        rows.push(...made);
        return this.shape(db, made);
      }
      case "update": {
        const hit = rows.filter((r) => this.matches(r));
        for (const r of hit) Object.assign(r, this.payload);
        return this.shape(db, hit);
      }
      case "upsert": {
        const list = (Array.isArray(this.payload) ? this.payload : [this.payload]) as Row[];
        const done: Row[] = [];
        for (const v of list) {
          const found = rows.find((r) => this.conflict.every((c) => same(r[c], v[c])));
          if (found) {
            Object.assign(found, v, { updated_at: v.updated_at ?? stamp() });
            done.push(found);
          } else {
            const made = withDefaults(this.table, v);
            rows.push(made);
            done.push(made);
          }
        }
        return this.shape(db, done);
      }
      case "delete": {
        const hit = rows.filter((r) => this.matches(r));
        removeRows(db, this.table, hit);
        return this.shape(db, hit);
      }
    }
  }
}

// Deletes rows with the foreign keys' own rules: restrict refuses, cascade follows.
function removeRows(db: Tables, table: string, gone: Row[]) {
  if (!gone.length) return;
  const ids = new Set(gone.map((r) => r.id ?? r.account_id));
  for (const fk of FOREIGN_KEYS) {
    if (fk.parent !== table || fk.onDelete !== "restrict") continue;
    if ((db[fk.child] ?? []).some((r) => r[fk.col] != null && ids.has(r[fk.col]))) {
      throw new QueryError(
        `update or delete on table "${table}" violates foreign key constraint "${fk.child}_${fk.col}_fkey" on table "${fk.child}"`,
        "23503",
      );
    }
  }
  for (const fk of FOREIGN_KEYS) {
    if (fk.parent !== table || fk.onDelete !== "cascade") continue;
    removeRows(db, fk.child, (db[fk.child] ?? []).filter((r) => ids.has(r[fk.col])));
  }
  const drop = new Set(gone);
  db[table] = (db[table] ?? []).filter((r) => !drop.has(r));
}

// ─── rpc ─────────────────────────────────────────────────────────────────────
class RpcCall implements PromiseLike<Result> {
  private one = false;
  constructor(private name: string, private args: Record<string, any>) {}
  single() {
    this.one = true;
    return this;
  }
  then<A = Result, B = never>(
    onfulfilled?: ((value: Result) => A | PromiseLike<A>) | null,
    onrejected?: ((reason: any) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve()
      .then((): Result => {
        const fn = RPCS[this.name];
        if (!fn) return { data: null, error: { message: `Could not find the function public.${this.name}`, code: "PGRST202" } };
        try {
          const db = getDb();
          const data = fn(db, this.args ?? {});
          saveDb();
          return { data: this.one && Array.isArray(data) ? (data[0] ?? null) : data, error: null };
        } catch (e) {
          const err = e as Error & { code?: string };
          return { data: null, error: { message: err.message, code: err.code } };
        }
      })
      .then(onfulfilled, onrejected);
  }
}

// ─── auth: always signed in as the demo user ─────────────────────────────────
const session = {
  access_token: "demo",
  refresh_token: "demo",
  token_type: "bearer",
  expires_in: 3600,
  user: {
    id: DEMO_USER_ID,
    email: "",
    user_metadata: { display_name: "Demo, sample data" },
    app_metadata: {},
    aud: "authenticated",
  },
};

const auth = {
  getSession: async () => ({ data: { session }, error: null }),
  getUser: async () => ({ data: { user: session.user }, error: null }),
  refreshSession: async () => ({ data: { session }, error: null }),
  onAuthStateChange: (cb: (event: string, s: typeof session | null) => void) => {
    setTimeout(() => cb("INITIAL_SESSION", session), 0);
    return { data: { subscription: { unsubscribe() {} } } };
  },
  signOut: async () => ({ error: null }),
  signInWithOAuth: async () => ({ data: null, error: null }),
};

export function createDemoClient() {
  return {
    from: (table: string) => new Query(table),
    rpc: (name: string, args?: Record<string, any>) => new RpcCall(name, args ?? {}),
    auth,
  };
}
