import { useEffect, useRef, useState } from "react";
import { Button } from "antd";
import { CalendarOutlined, DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { useIsMobile } from "@/hooks/useIsMobile";
import {
  NET_WORTH_GROUPS,
  assetsOf,
  debtsOf,
  groupTotal,
  liquidOf,
  pctChange,
  recordBefore,
  round2,
  type NetWorthGroup,
  type NetWorthLine,
  type NetWorthRecord,
} from "@/lib/netWorth";
import {
  Modal,
  FormBody,
  FormFooter,
  Field,
  TextInput,
  AmountInput,
  DateInput,
  Segmented,
  formatAmountResult,
} from "@/components/forms/FormKit";

const FIELDS: Record<NetWorthGroup, { example: string; add: string; hint?: string }> = {
  bank: { example: "e.g. Maybank", add: "Add account" },
  investments: { example: "e.g. Moomoo", add: "Add investment" },
  owed: { example: "e.g. Ali", add: "Add person" },
  nonliquid: {
    example: "e.g. EPF",
    add: "Add EPF, home or car",
    hint: "What takes time to turn into cash. Left out of the percentage.",
  },
  debts: { example: "e.g. Car loan", add: "Add debt" },
};
// Shown only when there is something to put in them.
const WHEN_USED: NetWorthGroup[] = ["owed"];

// The fields hold text while typing; `id` keeps each line's inputs its own.
interface Line {
  id: number;
  group: NetWorthGroup;
  name: string;
  amount: string;
}

// "40,000.50" → 40000.5; empty → 0; anything else → NaN.
function parse(text: string): number {
  const t = text.replace(/[,\s]/g, "").replace("−", "-");
  if (!t) return 0;
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? round2(Number(t)) : NaN;
}

// While typing, amounts are always readable, as in the app's other forms.
const rm = (n: number) =>
  `${n < 0 ? "− " : ""}RM ${Math.abs(n).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function NetWorthRecordForm({
  open,
  editing,
  records,
  now,
  nowInvested,
  missingRates,
  onClose,
  onSave,
  onDelete,
}: {
  open: boolean;
  /** The record being changed; null for a new one. */
  editing: NetWorthRecord | null;
  /** Newest first. */
  records: NetWorthRecord[];
  /** Today's position, which a new record starts from. */
  now: NetWorthLine[];
  nowInvested: number | null;
  /** Holding currencies with no exchange rate right now. */
  missingRates: string[];
  onClose: () => void;
  onSave: (record: Omit<NetWorthRecord, "id">) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const today = dayjs().format("YYYY-MM-DD");
  const isMobile = useIsMobile();
  const [date, setDate] = useState(today);
  const [source, setSource] = useState<"today" | "empty">("today");
  const [lines, setLines] = useState<Line[]>([]);
  const [invested, setInvested] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const nextId = useRef(0);

  const toText = (from: NetWorthLine[]) =>
    from.map((l) => ({ id: nextId.current++, group: l.group, name: l.name, amount: formatAmountResult(l.amount) }));
  const investedText = (n: number | null) => (n == null ? "" : formatAmountResult(n));
  const blank = (group: NetWorthGroup): Line => ({ id: nextId.current++, group, name: "", amount: "" });

  const startFrom = (from: "today" | "empty") => {
    setSource(from);
    setLines(from === "today" ? toText(now) : [blank("bank"), blank("investments")]);
    setInvested(from === "today" ? investedText(nowInvested) : "");
    setError("");
  };

  // Fill in on open only: a background refresh must not wipe what is being typed.
  useEffect(() => {
    if (!open) return;
    if (editing) {
      setDate(editing.date);
      setLines(toText(editing.lines));
      setInvested(investedText(editing.invested));
      setError("");
    } else {
      setDate(today);
      startFrom("today");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const change = (next: Line[]) => {
    setLines(next);
    setError("");
  };
  const update = (id: number, patch: Partial<Line>) =>
    change(lines.map((l) => (l.id === id ? { ...l, ...patch } : l)));

  // Lines left completely empty are dropped.
  const filled = lines
    .filter((l) => l.name.trim() || l.amount.trim())
    .map((l) => ({ ...l, name: l.name.trim(), value: parse(l.amount) }));
  const asLines: NetWorthLine[] = filled.map((l) => ({
    group: l.group,
    name: l.name,
    amount: Number.isNaN(l.value) ? 0 : l.value,
  }));
  const liquid = liquidOf(asLines);
  const assets = assetsOf(asLines);
  const debts = debtsOf(asLines);
  const previous = date ? recordBefore(records, date, editing?.id) : null;
  const pct = previous ? pctChange(liquid, liquidOf(previous.lines)) : "";
  const groups = NET_WORTH_GROUPS.filter(
    ({ id }) => !WHEN_USED.includes(id) || [...now, ...lines].some((l) => l.group === id),
  );

  const problem = () => {
    if (!date) return "Pick a date.";
    if (date > today) return "Pick today or an earlier date.";
    if (records.some((r) => r.date === date && r.id !== editing?.id))
      return `You already have a record for ${dayjs(date).format("D MMM YYYY")}. Edit that one, or pick another date.`;
    for (const l of filled) {
      if (!l.name) return `Give the line with RM ${l.amount.trim()} a name.`;
      if (!l.amount.trim()) return `Enter an amount for ${l.name}, or remove the line.`;
      if (Number.isNaN(l.value)) return `The amount for ${l.name} isn’t a number.`;
      if (l.group === "debts" && l.value < 0) return `Enter ${l.name} without the minus. Debts are taken off for you.`;
    }
    if (Number.isNaN(parse(invested))) return "The amount you put in isn’t a number.";
    if (!filled.some((l) => l.group !== "debts")) return "Add at least one amount.";
    return "";
  };

  const save = async () => {
    const found = problem();
    setError(found);
    if (found) return;
    setSaving(true);
    try {
      await onSave({ date, invested: invested.trim() ? parse(invested) : null, lines: asLines });
    } catch (e: any) {
      setError(e?.message ?? "Couldn’t save. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Edit Record" : "New Record"}
      icon={<CalendarOutlined />}
      width={620}
      fullscreen
      fill
    >
      <div className="fm-scroll">
        <FormBody>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: isMobile || editing ? "minmax(0, 1fr)" : "minmax(0, 1fr) minmax(0, 1fr)",
              gap: 14,
            }}
          >
            <Field label="Date" required>
              <DateInput
                value={date}
                max={today}
                onChange={(v) => {
                  setDate(v);
                  setError("");
                }}
              />
            </Field>
            {!editing && (
              <Field label="Start with">
                <Segmented
                  value={source}
                  onChange={startFrom}
                  options={[
                    { value: "today", label: "Today’s amounts" },
                    { value: "empty", label: "Empty" },
                  ]}
                />
              </Field>
            )}
          </div>

          {!editing && source === "today" && date && date < today && (
            <div className="nw-past">
              <span>That date has passed, but these are today’s amounts.</span>
              <button
                type="button"
                className="btn-ghost"
                style={{ height: 44, flex: "0 0 auto", color: "var(--t1)" }}
                onClick={() => startFrom("empty")}
              >
                Start empty
              </button>
            </div>
          )}
          {!editing && source === "today" && missingRates.length > 0 && (
            <div className="nw-past" style={{ minHeight: 44 }}>
              No exchange rate for {missingRates.join(", ")} right now, so those holdings count as RM. Check the Holdings
              amount before saving.
            </div>
          )}

          {groups.map(({ id, title }) => (
            <div key={id} className="field">
              <div className="field-lbl">
                {title}
                <span
                  style={{ marginLeft: "auto", color: "var(--t2)", fontVariantNumeric: "tabular-nums" }}
                >
                  {rm(groupTotal(asLines, id))}
                </span>
              </div>
              {FIELDS[id].hint && (
                <div className="field-hint" style={{ color: "var(--t2)", marginBottom: 2 }}>
                  {FIELDS[id].hint}
                </div>
              )}
              {lines
                .filter((l) => l.group === id)
                .map((l) => (
                  <div key={l.id} className="nw-edit">
                    <TextInput
                      value={l.name}
                      onChange={(name) => update(l.id, { name })}
                      placeholder={FIELDS[id].example}
                      ariaLabel="Name"
                    />
                    <AmountInput
                      value={l.amount}
                      onChange={(amount) => update(l.id, { amount })}
                      ariaLabel={`Amount for ${l.name.trim() || "this line"}`}
                    />
                    <button
                      type="button"
                      className="inc-remove"
                      aria-label={`Remove ${l.name.trim() || "line"}`}
                      onClick={() => change(lines.filter((x) => x.id !== l.id))}
                    >
                      <DeleteOutlined />
                    </button>
                  </div>
                ))}
              <Button
                type="dashed"
                className="btn-add"
                block
                icon={<PlusOutlined />}
                style={{ height: 44, borderRadius: 10 }}
                onClick={() => change([...lines, blank(id)])}
              >
                {FIELDS[id].add}
              </Button>
              {id === "investments" && (
                <div style={{ marginTop: 8 }}>
                  <Field label="How much of it you put in" hint="Deposits less withdrawals. The rest counts as profit.">
                    <AmountInput
                      value={invested}
                      onChange={(v) => {
                        setInvested(v);
                        setError("");
                      }}
                      placeholder="Optional"
                      ariaLabel="How much of it you put in"
                    />
                  </Field>
                </div>
              )}
            </div>
          ))}
          <div style={{ height: 8, flex: "0 0 auto" }} />
        </FormBody>
      </div>

      <div
        style={{
          flex: "0 0 auto",
          borderTop: "1px solid var(--line-soft)",
          padding: isMobile ? "10px 16px 0" : "14px 22px 0",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <div className="flex items-baseline justify-between" style={{ gap: 12 }}>
          <span style={{ fontSize: 14, fontWeight: 600 }}>Liquid assets</span>
          <span style={{ fontSize: 18, fontWeight: 700 }}>{rm(liquid)}</span>
        </div>
        <div
          className="flex items-baseline justify-between"
          style={{ gap: 12, marginTop: 2, fontSize: 12.5, color: "var(--t2)" }}
        >
          <span>
            {debts > 0
              ? `Net worth ${rm(round2(assets - debts))}`
              : assets > liquid
                ? `With non-liquid ${rm(assets)}`
                : "No debts added"}
          </span>
          {pct && (
            <span style={{ fontWeight: 600, color: pct.startsWith("−") ? "var(--neg)" : "var(--pos)" }}>
              {pct} since {dayjs(previous!.date).format("D MMM YYYY")}
            </span>
          )}
        </div>
        <div role="alert" style={{ fontSize: 13, color: "var(--neg)", marginTop: error ? 8 : 0 }}>
          {error}
        </div>
      </div>
      <FormFooter
        primary={editing ? "Save Changes" : "Save Record"}
        onPrimary={save}
        onCancel={onClose}
        loading={saving}
        danger={editing ? "Delete" : undefined}
        onDanger={editing ? onDelete : undefined}
        confirm={
          editing
            ? {
                title: "Delete this record?",
                content: `The record for ${dayjs(editing.date).format("D MMM YYYY")}, ${rm(liquidOf(editing.lines))}, will be removed. Your accounts stay as they are. This can’t be undone.`,
              }
            : undefined
        }
      />
    </Modal>
  );
}
