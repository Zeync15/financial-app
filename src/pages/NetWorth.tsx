import { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { message } from "antd";
import { EditOutlined, LeftOutlined, PlusOutlined, RightOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { api } from "@/lib/api";
import { getRatesToMYR, peekRatesToMYR } from "@/lib/fxService";
import { MASK, amountsHidden, useAmountsHidden } from "@/lib/privacy";
import {
  NET_WORTH_GROUPS,
  assetsOf,
  comparableBefore,
  currentInvested,
  currentPosition,
  debtsOf,
  groupTotal,
  liquidOf,
  pctChange,
  recordBefore,
  round2,
  sameNonLiquid,
  type NetWorthLine,
  type NetWorthRecord,
} from "@/lib/netWorth";
import { useIsMobile } from "@/hooks/useIsMobile";
import { useFabAction } from "@/hooks/useFabAction";
import PrivacyToggle from "@/components/common/PrivacyToggle";
import EmptyState from "@/components/common/EmptyState";
import { SelectInput } from "@/components/forms/FormKit";
import { Busy, Sk, SkGroups } from "@/components/common/Skeleton";
import AssetsChart, { type AssetsPoint } from "@/components/dashboard/AssetsChart";
import NetWorthRecordForm from "@/components/dashboard/NetWorthRecordForm";

const LIST = "/dashboard/net-worth";

type Position = Parameters<typeof currentPosition>[0];
type Flow = Parameters<typeof currentInvested>[0][number];

const fmt = (n: number) =>
  amountsHidden()
    ? MASK
    : Math.abs(n).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rm = (n: number) => `${n < 0 ? "− " : ""}RM ${fmt(n)}`;
const signed = (n: number) => `${n < 0 ? "−" : "+"} RM ${fmt(n)}`;
const tone = (n: number) => (n < 0 ? "var(--neg)" : "var(--pos)");
const day = (iso: string) => dayjs(iso).format("D MMM YYYY");
// "+ RM 6,325.13 · + 25.57%"; the percentage is left out when it can't be worked out.
const change = (now: number, was: number) =>
  [signed(round2(now - was)), pctChange(now, was)].filter(Boolean).join(" · ");

const num = { fontVariantNumeric: "tabular-nums" } as const;

// What the page needs to work out today's figures, and the saved records.
interface PageData {
  records: NetWorthRecord[];
  position: Position;
  flows: Flow[];
}

function peekData(): PageData | null {
  const records = api.peek<NetWorthRecord[]>("/net-worth-records");
  const accounts = api.peek<Position["accounts"]>("/accounts");
  const portfolios = api.peek<Position["portfolios"]>("/portfolios");
  const loans = api.peek<Position["loans"]>("/loans");
  const instalments = api.peek<Position["instalments"]>("/instalments");
  const settings = api.peek<Record<string, string>>("/settings");
  const flows = api.peek<Flow[]>("/investment-flows");
  if (!records || !accounts || !portfolios || !loans || !instalments || !settings || !flows) return null;
  const currencies = portfolios.flatMap((p) => p.holdings.map((h) => h.currency));
  const rates = peekRatesToMYR(currencies);
  // Wait for the rates: a new record opened meanwhile would copy a wrong total.
  if (currencies.some((c) => rates[c] == null)) return null;
  return { records, flows, position: { accounts, portfolios, rates, loans, instalments, settings } };
}

async function loadData(): Promise<PageData> {
  const [records, accounts, [portfolios, rates], loans, instalments, settings, flows] = await Promise.all([
    api.get<NetWorthRecord[]>("/net-worth-records"),
    api.get<Position["accounts"]>("/accounts"),
    api.get<Position["portfolios"]>("/portfolios").then(async (p) => {
      const currencies = p.flatMap((pf) => pf.holdings.map((h) => h.currency));
      return [p, currencies.length ? await getRatesToMYR(currencies) : {}] as const;
    }),
    api.get<Position["loans"]>("/loans"),
    api.get<Position["instalments"]>("/instalments"),
    api.get<Record<string, string>>("/settings"),
    api.get<Flow[]>("/investment-flows"),
  ]);
  return { records, flows, position: { accounts, portfolios, rates, loans, instalments, settings } };
}

// Liquid, non-liquid and the two together, each now and at the record compared with.
const assetRows = (lines: NetWorthLine[], was: NetWorthLine[] | undefined) =>
  [
    { label: "Liquid", of: liquidOf },
    { label: "Non-liquid", of: (l: NetWorthLine[]) => groupTotal(l, "nonliquid") },
    { label: "Total assets", of: assetsOf, strong: true },
  ].map(({ label, of, strong }) => ({ label, strong, value: of(lines), was: was && of(was) }));

// "+ RM 25,677.09 · + 31.09%" in its color, or "No change".
function Growth({ now, was }: { now: number; was: number }) {
  const diff = round2(now - was);
  return (
    <span style={{ ...num, fontWeight: 600, color: diff === 0 ? "var(--t2)" : tone(diff) }}>
      {diff === 0 ? "No change" : change(now, was)}
    </span>
  );
}

// What's owned now, liquid and not, and how much each grew since a record the user picks.
function AssetsGrowth({ now, records, today }: { now: NetWorthLine[]; records: NetWorthRecord[]; today: string }) {
  const [since, setSince] = useState("");
  const choices = comparableBefore(records, now, today);
  const from = choices.find((r) => r.id === since) ?? choices[0];
  const notes: Record<string, string> = {
    Liquid: "Bank, cash and investments",
    "Non-liquid": now
      .filter((l) => l.group === "nonliquid")
      .map((l) => l.name)
      .join(" · "),
    "Total assets": "Liquid + non-liquid",
  };
  return (
    <div className="flex flex-col" style={{ gap: 14, paddingBottom: 14, borderBottom: "1px solid var(--line-soft)" }}>
      {from && (
        <label className="nw-since flex items-center justify-between" style={{ gap: 12 }}>
          <span style={{ color: "var(--t2)" }}>Growth since</span>
          <span style={{ flex: "0 0 auto", width: 150 }}>
            <SelectInput
              value={from.id}
              onChange={setSince}
              options={choices.map((r) => ({ value: r.id, label: day(r.date) }))}
            />
          </span>
        </label>
      )}
      {assetRows(now, from?.lines).map((r) => (
        <div
          key={r.label}
          className="flex items-start justify-between"
          style={{ gap: 14, ...(r.strong && { paddingTop: 14, borderTop: "1px solid var(--line-soft)" }) }}
        >
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: r.strong ? 600 : 400 }}>{r.label}</div>
            <div
              style={{ marginTop: 2, fontSize: 12.5, color: "var(--t2)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
            >
              {notes[r.label]}
            </div>
          </div>
          <div style={{ flex: "0 0 auto", textAlign: "right" }}>
            <div style={{ ...num, fontWeight: r.strong ? 700 : 600 }}>{rm(r.value)}</div>
            {r.was != null && (
              <div style={{ marginTop: 2, fontSize: 12.5 }}>
                <Growth now={r.value} was={r.was} />
              </div>
            )}
          </div>
        </div>
      ))}
      {!from && (
        <div style={{ fontSize: 12.5, color: "var(--t2)" }}>
          No earlier record has the same non-liquid items, so there’s no growth to show yet.
        </div>
      )}
    </div>
  );
}

// One record: every line in its group, what was put in and the profit, total
// assets and their growth, then the debts and the net worth.
function RecordDetail({
  record,
  previous,
  comparable,
  isMobile,
  onEdit,
}: {
  record: NetWorthRecord;
  previous: NetWorthRecord | null;
  /** The latest earlier record with the same non-liquid things; total assets compare with it. */
  comparable: NetWorthRecord | undefined;
  isMobile: boolean;
  onEdit: () => void;
}) {
  const total = liquidOf(record.lines);
  const before = previous ? liquidOf(previous.lines) : 0;
  const nonLiquid = groupTotal(record.lines, "nonliquid");
  const debts = debtsOf(record.lines);
  const net = round2(assetsOf(record.lines) - debts);
  return (
    <section className="panel nw-detail" style={{ overflow: "hidden", minWidth: 0 }} aria-label="Record details">
      <div style={{ padding: isMobile ? 18 : "20px 18px" }}>
        <div className="flex items-start justify-between" style={{ gap: 12 }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ color: "var(--t2)", fontSize: 13 }}>
              {isMobile ? "Liquid assets" : `Liquid assets on ${day(record.date)}`}
            </div>
            <div style={{ ...num, fontSize: isMobile ? 26 : 30, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.25, marginTop: 4 }}>
              {rm(total)}
            </div>
          </div>
          <button
            type="button"
            className="btn-pill btn-ghost"
            style={{ height: 44, flex: "0 0 auto", display: "inline-flex", alignItems: "center", gap: 8 }}
            onClick={onEdit}
          >
            <EditOutlined />
            Edit
          </button>
        </div>
        <div style={{ ...num, fontSize: 13, color: "var(--t2)", marginTop: 4 }}>
          {previous ? (
            <>
              <span style={{ color: tone(total - before), fontWeight: 600 }}>{change(total, before)}</span> since{" "}
              {day(previous.date)}
            </>
          ) : (
            "First record"
          )}
        </div>
      </div>

      {NET_WORTH_GROUPS.map(({ id, title }) => {
        const lines = record.lines.filter((l) => l.group === id);
        // Older records don't have non-liquid yet, and the net worth needs it, so it says so.
        const missing = !lines.length;
        if (missing && id !== "nonliquid") return null;
        const debt = id === "debts";
        const sign = debt ? -1 : 1;
        const sum = groupTotal(record.lines, id);
        // A home added to the list isn't growth, so non-liquid only compares like with like.
        const hadBefore =
          previous?.lines.some((l) => l.group === id) &&
          (id !== "nonliquid" || sameNonLiquid(previous.lines, record.lines));
        const diff = hadBefore ? round2(sum - groupTotal(previous!.lines, id)) : 0;
        const invested = id === "investments" ? record.invested : null;
        const profit = invested == null ? 0 : round2(sum - invested);
        return (
          <div key={id}>
            <div className="grp-head">
              <span className="d" style={{ color: "var(--t2)" }}>
                {title}
              </span>
              <span className="t" style={num}>
                {diff !== 0 && (
                  <span style={{ color: tone(diff * sign), fontWeight: 500, marginRight: 12 }}>{signed(diff)}</span>
                )}
                <span style={{ color: missing ? "var(--t2)" : debt ? "var(--neg)" : "var(--t1)" }}>
                  {missing ? "Not recorded" : rm(sum * sign)}
                </span>
              </span>
            </div>
            <div style={{ padding: missing ? 0 : "6px 0" }}>
              {lines.map((l, i) => (
                <div key={i} className="nw-line">
                  <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {l.name}
                  </span>
                  <span
                    style={{ ...num, flex: "0 0 auto", fontWeight: 600, color: l.amount * sign < 0 ? "var(--neg)" : "var(--t1)" }}
                  >
                    {rm(l.amount * sign)}
                  </span>
                </div>
              ))}
              {invested != null && (
                <div className="nw-box flex flex-col" style={{ margin: "6px 18px 4px" }}>
                  <div className="flex justify-between" style={{ gap: 12 }}>
                    <span style={{ color: "var(--t2)" }}>You put in</span>
                    <span style={{ ...num, fontWeight: 600 }}>{rm(invested)}</span>
                  </div>
                  <div className="flex justify-between" style={{ gap: 12 }}>
                    <span style={{ color: "var(--t2)" }}>{profit < 0 ? "Loss" : "Profit"}</span>
                    <span style={{ ...num, fontWeight: 600, color: tone(profit) }}>{change(sum, invested)}</span>
                  </div>
                </div>
              )}
            </div>
            {id === "nonliquid" && !missing && (
              <div style={{ padding: "13px 18px", borderTop: "1px solid var(--line)" }}>
                <div className="flex items-baseline justify-between" style={{ gap: 14 }}>
                  <span style={{ fontSize: 14, fontWeight: 600 }}>Total assets</span>
                  <span style={{ ...num, flex: "0 0 auto", fontSize: 17, fontWeight: 700 }}>{rm(assetsOf(record.lines))}</span>
                </div>
                {comparable ? (
                  <div className="nw-box flex flex-col" style={{ marginTop: 12 }}>
                    <div style={{ color: "var(--t2)" }}>Growth since {day(comparable.date)}</div>
                    {assetRows(record.lines, comparable.lines).map((r) => (
                      <div key={r.label} className="flex justify-between" style={{ gap: 12 }}>
                        <span style={{ color: r.strong ? "var(--t1)" : "var(--t2)", fontWeight: r.strong ? 600 : 400 }}>
                          {r.label}
                        </span>
                        <Growth now={r.value} was={r.was!} />
                      </div>
                    ))}
                  </div>
                ) : (
                  previous && (
                    <div style={{ marginTop: 4, fontSize: 12.5, color: "var(--t2)" }}>
                      No earlier record has the same non-liquid items, so there’s no growth to show.
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        );
      })}

      {debts > 0 && (
        <div
          className="flex items-baseline justify-between"
          style={{ gap: 14, padding: "15px 18px", borderTop: "1px solid var(--line)" }}
        >
          <span style={{ fontSize: 14, fontWeight: 600 }}>
            Net worth
            {nonLiquid <= 0 && (
              <span style={{ fontSize: 12.5, fontWeight: 400, color: "var(--t2)" }}> without non-liquid</span>
            )}
          </span>
          <span style={{ ...num, fontSize: 17, fontWeight: 700, color: net < 0 ? "var(--neg)" : "var(--t1)" }}>
            {rm(net)}
          </span>
        </div>
      )}
      {debts <= 0 && (
        <div style={{ padding: "13px 18px", borderTop: "1px solid var(--line-soft)", fontSize: 13, color: "var(--t2)" }}>
          {nonLiquid > 0
            ? "Debts aren’t in this record, so it can’t show net worth."
            : "No debts in this record, so it shows assets only."}
        </div>
      )}
    </section>
  );
}

export default function NetWorth() {
  const [data, setData] = useState<PageData | null>(peekData);
  const [failed, setFailed] = useState("");
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { id } = useParams();
  useAmountsHidden(); // re-render when the eye flips

  const load = () => {
    setFailed("");
    return loadData()
      .then(setData)
      .catch((e) => setFailed(e?.message ?? "Something went wrong"));
  };
  useEffect(() => {
    load();
    window.addEventListener("transaction-added", load);
    return () => window.removeEventListener("transaction-added", load);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The record form has its own address, so the back gesture closes it.
  // Opened straight at that address (a reload): start from the page behind it,
  // so the form never shows amounts that are hidden or not loaded yet.
  const isNew = pathname === `${LIST}/new`;
  const isEdit = pathname.endsWith("/edit");
  const [openedAtForm, setOpenedAtForm] = useState(isNew || isEdit);
  useEffect(() => {
    if (!isNew && !isEdit) setOpenedAtForm(false);
  }, [isNew, isEdit]);
  useEffect(() => {
    if (isNew || isEdit) navigate(isEdit ? `${LIST}/${id}` : LIST, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const records = data?.records ?? [];
  const now = useMemo(() => (data ? currentPosition(data.position) : []), [data]);
  const nowInvested = useMemo(
    () => (data ? currentInvested(data.flows, data.position.accounts) : null),
    [data],
  );
  const missingRates = useMemo(() => {
    if (!data) return [];
    const { portfolios, rates } = data.position;
    return [...new Set(portfolios.flatMap((p) => p.holdings.map((h) => h.currency)))].filter((c) => rates[c] == null);
  }, [data]);

  // Phone: the record in the address, on a page of its own. Desktop: beside the
  // list, the latest one until another is picked.
  const picked = records.find((r) => r.id === id) ?? null;
  const shown = picked ?? (isMobile ? null : (records[0] ?? null));
  const showList = !isMobile || !picked;

  const openNew = () => navigate(`${LIST}/new`);
  useFabAction(openNew);
  // Desktop picks replace the address, so Back leaves the page in one step.
  const openRecord = (recordId: string) => navigate(`${LIST}/${recordId}`, { replace: !isMobile });
  const closeForm = () => navigate(isEdit && id ? `${LIST}/${id}` : LIST, { replace: true });

  const save = async (next: Omit<NetWorthRecord, "id">) => {
    const saved =
      isEdit && id
        ? await api.put<NetWorthRecord>(`/net-worth-records/${id}`, next)
        : await api.post<NetWorthRecord>("/net-worth-records", next);
    // In the list at once, so the record's page has it to show.
    setData(
      (d) =>
        d && {
          ...d,
          records: [...d.records.filter((r) => r.id !== saved.id), saved].sort((a, b) => (a.date < b.date ? 1 : -1)),
        },
    );
    message.success(isEdit ? "Record updated" : "Record saved");
    navigate(`${LIST}/${saved.id}`, { replace: true });
    load();
  };

  const remove = async () => {
    try {
      await api.delete(`/net-worth-records/${id}`);
    } catch (e: any) {
      message.error(e?.message ?? "Couldn’t delete the record");
      throw e; // keeps the confirmation open for another try
    }
    setData((d) => d && { ...d, records: d.records.filter((r) => r.id !== id) });
    message.success("Record deleted");
    navigate(LIST, { replace: true });
    load();
  };

  const total = liquidOf(now);
  const hasNonLiquid = now.some((l) => l.group === "nonliquid");
  const debts = debtsOf(now);
  const net = round2(assetsOf(now) - debts);
  const last = records[0];
  const lastTotal = last ? liquidOf(last.lines) : 0;
  const sinceLast = round2(total - lastTotal);
  const today = dayjs().format("YYYY-MM-DD");
  const points: AssetsPoint[] = [...records].reverse().map((r) => ({ id: r.id, date: r.date, total: liquidOf(r.lines) }));
  if (last && last.date < today) points.push({ id: "now", date: today, total });

  const years: { year: string; records: NetWorthRecord[] }[] = [];
  for (const r of records) {
    const year = r.date.slice(0, 4);
    if (years[years.length - 1]?.year !== year) years.push({ year, records: [] });
    years[years.length - 1]!.records.push(r);
  }

  const onRecordPage = isMobile && !!picked;
  const overview = (
    <div className="flex flex-col" style={{ gap: 16, minWidth: 0 }}>
      <section className="panel" style={{ padding: isMobile ? 18 : "20px 18px" }} aria-label="Liquid assets over time">
        <div style={{ color: "var(--t2)", fontSize: 13 }}>Liquid assets now</div>
        <div style={{ ...num, fontSize: isMobile ? 26 : 30, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.25, marginTop: 4 }}>
          {rm(total)}
        </div>
        {last && (
          <div style={{ ...num, fontSize: 13, color: "var(--t2)", marginTop: 4 }}>
            {sinceLast === 0 ? (
              "No change"
            ) : (
              <span style={{ color: tone(sinceLast), fontWeight: 600 }}>{change(total, lastTotal)}</span>
            )}{" "}
            since {day(last.date)}
          </div>
        )}
        <AssetsChart
          points={points}
          selectedId={isMobile ? undefined : shown?.id}
          onPick={openRecord}
          height={isMobile ? 150 : 210}
        />
        <div
          className="flex flex-col"
          style={{ gap: 10, marginTop: 18, paddingTop: 16, borderTop: "1px solid var(--line-soft)", fontSize: 14 }}
        >
          {hasNonLiquid && <AssetsGrowth now={now} records={records} today={today} />}
          {[
            ...(hasNonLiquid ? [] : [{ label: "Non-liquid", value: 0 }]),
            { label: "Debts", value: -debts },
            { label: "Net worth", value: net, strong: true },
          ].map((r) => (
            <div key={r.label} className="flex items-baseline justify-between" style={{ gap: 14 }}>
              <span style={{ color: r.strong ? "var(--t1)" : "var(--t2)", fontWeight: r.strong ? 600 : 400 }}>
                {r.label}
              </span>
              <span
                style={{ ...num, flex: "0 0 auto", fontWeight: r.strong ? 700 : 600, color: r.value < 0 ? "var(--neg)" : "var(--t1)" }}
              >
                {rm(r.value)}
              </span>
            </div>
          ))}
        </div>
      </section>

      <section className="panel" style={{ overflow: "hidden" }} aria-label="Records">
        {years.map((y, i) => (
          <div key={y.year}>
            <div className="grp-head">
              <span className="d" style={{ color: "var(--t2)" }}>
                {y.year}
              </span>
              {i === 0 && <span style={{ fontSize: 12, color: "var(--t2)" }}>Liquid assets</span>}
            </div>
            {y.records.map((r) => {
              const before = recordBefore(records, r.date);
              const sum = liquidOf(r.lines);
              const was = before ? liquidOf(before.lines) : 0;
              const on = !isMobile && r.id === shown?.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  className={on ? "nw-row on" : "nw-row"}
                  aria-current={on || undefined}
                  onClick={() => openRecord(r.id)}
                >
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: "block", fontSize: 14, fontWeight: 600 }}>{day(r.date)}</span>
                    <span style={{ ...num, display: "block", fontSize: 12, color: "var(--t2)", marginTop: 2 }}>
                      {before ? `${signed(round2(sum - was))} since ${day(before.date)}` : "First record"}
                    </span>
                  </span>
                  <span style={{ ...num, flex: "0 0 auto", textAlign: "right", fontWeight: 600 }}>
                    <span style={{ display: "block", fontSize: 14 }}>{rm(sum)}</span>
                    {before && (
                      <span style={{ display: "block", fontSize: 12, marginTop: 2, color: tone(sum - was) }}>
                        {pctChange(sum, was)}
                      </span>
                    )}
                  </span>
                  {isMobile && <RightOutlined style={{ fontSize: 12, color: "var(--t3)" }} />}
                </button>
              );
            })}
          </div>
        ))}
      </section>
    </div>
  );

  return (
    <div>
      <div className="titlebar">
        <div className="flex items-center" style={{ gap: 4, minWidth: 0, marginLeft: -12 }}>
          <button
            type="button"
            className="nw-back"
            aria-label={onRecordPage ? "Back to history" : "Back to Dashboard"}
            onClick={() => navigate(onRecordPage ? LIST : "/dashboard", { replace: onRecordPage })}
          >
            <LeftOutlined />
          </button>
          <h1 className="h1" style={{ fontSize: isMobile ? 22 : 26, whiteSpace: "nowrap" }}>
            {onRecordPage ? day(picked!.date) : "Net worth history"}
          </h1>
        </div>
        <div className="titlebar-actions">
          <PrivacyToggle />
          {!isMobile && (
            <button type="button" className="btn-primary-emerald" onClick={openNew} disabled={!data}>
              <PlusOutlined />
              New Record
            </button>
          )}
        </div>
      </div>

      {failed && !data ? (
        <div className="panel nw-empty" role="alert" style={{ padding: "40px 24px", textAlign: "center" }}>
          <div style={{ fontSize: 16, fontWeight: 600 }}>Couldn’t load your records</div>
          <div style={{ fontSize: 14, color: "var(--t2)", margin: "8px 0 16px" }}>{failed}</div>
          <button type="button" className="btn-pill btn-ghost" style={{ height: 44 }} onClick={load}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <Busy style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="panel" style={{ padding: 18 }}>
            <Sk w={110} h={13} />
            <Sk w={210} h={26} style={{ marginTop: 12 }} />
            <Sk w="100%" h={isMobile ? 150 : 210} style={{ marginTop: 24 }} />
          </div>
          <div className="panel" style={{ overflow: "hidden" }}>
            <SkGroups groups={[3]} head="grp-head" />
          </div>
        </Busy>
      ) : records.length === 0 ? (
        <div className="panel nw-empty flex flex-col items-center" style={{ paddingBottom: 40 }}>
          <EmptyState emoji="bar_chart">
            <span style={{ display: "block", fontSize: 16, fontWeight: 600, color: "var(--t1)" }}>No records yet</span>
            <span style={{ display: "block", maxWidth: 380, marginTop: 6 }}>
              Save what you own on a date, like the start or middle of the year, and see how it grows.
            </span>
          </EmptyState>
          <button type="button" className="btn-primary-emerald" style={{ height: 44 }} onClick={openNew}>
            <PlusOutlined />
            New Record
          </button>
        </div>
      ) : (
        <div className={isMobile ? "fade-in" : "nw-grid fade-in"}>
          {showList && overview}
          {shown && (
            <RecordDetail
              record={shown}
              previous={recordBefore(records, shown.date)}
              comparable={comparableBefore(records, shown.lines, shown.date)[0]}
              isMobile={isMobile}
              onEdit={() => navigate(`${LIST}/${shown.id}/edit`, { replace: !isMobile })}
            />
          )}
        </div>
      )}

      <NetWorthRecordForm
        open={!!data && !openedAtForm && (isNew || (isEdit && !!picked))}
        editing={isEdit ? picked : null}
        records={records}
        now={now}
        nowInvested={nowInvested}
        missingRates={missingRates}
        onClose={closeForm}
        onSave={save}
        onDelete={remove}
      />
    </div>
  );
}
