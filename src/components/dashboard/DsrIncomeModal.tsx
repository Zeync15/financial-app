import { useEffect, useRef, useState } from "react";
import { Button, message } from "antd";
import { DeleteOutlined, PlusOutlined } from "@ant-design/icons";
import { countedIncome, type DsrIncome } from "@/lib/dsrIncome";
import {
  Modal,
  FormBody,
  Field,
  TextInput,
  AmountInput,
  SelectInput,
  FormFooter,
  formatAmountResult,
} from "@/components/forms/FormKit";

// Simple balance-scale icon used in the DSR mini-stat + modal header.
export const ScaleIcon = () => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    width="1em"
    height="1em"
  >
    <path d="M12 4v17M5 21h14M6 8h12M6 8l-3 7a3 3 0 0 0 6 0L6 8zM18 8l-3 7a3 3 0 0 0 6 0L18 8z" />
  </svg>
);

const COUNTED_OPTIONS = [100, 90, 80, 70, 60, 50].map((n) => ({
  value: String(n),
  label: `Count ${n}%`,
}));

// The fields hold text while typing; `id` keeps each line's inputs its own.
interface Line {
  id: number;
  name: string;
  amount: string;
  counted: string;
}

const fmt = (n: number) =>
  n.toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function DsrIncomeModal({
  open,
  onClose,
  value,
  monthlyDebt,
  onSave,
}: {
  open: boolean;
  onClose: () => void;
  value: DsrIncome;
  /** Loan repayments a month, for the ratio preview. */
  monthlyDebt: number;
  onSave: (income: DsrIncome) => Promise<void>;
}) {
  const [salary, setSalary] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [saving, setSaving] = useState(false);
  const nextId = useRef(0);

  // Fill in on open only: a background refresh must not wipe what is being typed.
  useEffect(() => {
    if (!open) return;
    setSalary(value.salary ? formatAmountResult(value.salary) : "");
    setLines(
      value.other.map((o) => ({
        id: nextId.current++,
        name: o.name,
        amount: formatAmountResult(o.amount),
        counted: String(o.counted),
      })),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const update = (id: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));

  // Lines left completely empty are dropped.
  const filled = lines.filter((l) => l.name.trim() || l.amount);
  const income: DsrIncome = {
    salary: Number(salary) || 0,
    other: filled.map((l) => ({
      name: l.name.trim() || "Other income",
      amount: Number(l.amount) || 0,
      counted: Number(l.counted),
    })),
  };
  const total = countedIncome(income);

  const save = async () => {
    if (income.salary <= 0) {
      message.error("Enter your salary");
      return;
    }
    const missing = income.other.find((o) => o.amount <= 0);
    if (missing) {
      message.error(`Enter an amount for ${missing.name}`);
      return;
    }
    setSaving(true);
    try {
      await onSave(income);
    } finally {
      setSaving(false);
    }
  };

  const summaryRow = (label: string, text: string) => (
    <div className="flex items-baseline justify-between">
      <span style={{ fontSize: 13, color: "var(--t2)" }}>{label}</span>
      <span style={{ fontSize: 14, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{text}</span>
    </div>
  );

  return (
    <Modal open={open} onClose={onClose} title="Monthly income" icon={<ScaleIcon />} width={600} fullscreen>
      <FormBody>
        {/* Marks the page so its buttons stick above the bottom nav once it scrolls. */}
        <div className="rt-form" style={{ display: "contents" }} />
        <Field label="Salary" required hint="Take-home pay after EPF, SOCSO and tax.">
          <AmountInput value={salary} onChange={setSalary} maxDecimals={2} />
        </Field>

        <Field label="Other income">
          <div className="field-hint">
            For rent, enter the full amount. Don’t take off the property’s loan, it’s already counted.
          </div>
          {lines.map((l) => (
            <div key={l.id} className="inc-line">
              <div style={{ gridArea: "name" }}>
                <TextInput
                  value={l.name}
                  onChange={(name) => update(l.id, { name })}
                  placeholder="e.g. Rental"
                />
              </div>
              <div style={{ gridArea: "amount" }}>
                <AmountInput
                  value={l.amount}
                  onChange={(amount) => update(l.id, { amount })}
                  maxDecimals={2}
                />
              </div>
              <div style={{ gridArea: "counted" }}>
                <SelectInput
                  value={l.counted}
                  onChange={(counted) => update(l.id, { counted })}
                  options={COUNTED_OPTIONS}
                />
              </div>
              <button
                type="button"
                className="inc-remove"
                aria-label={`Remove ${l.name.trim() || "income"}`}
                onClick={() => setLines((ls) => ls.filter((x) => x.id !== l.id))}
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
            onClick={() =>
              setLines((ls) => [...ls, { id: nextId.current++, name: "", amount: "", counted: "100" }])
            }
          >
            Add income
          </Button>
        </Field>

        <div
          className="flex flex-col gap-2"
          style={{
            padding: "12px 14px",
            borderRadius: 10,
            background: "rgba(255,255,255,0.03)",
            border: "1px solid var(--line-soft)",
          }}
        >
          {summaryRow("Income counted", `RM ${fmt(total)}`)}
          {summaryRow("Loans a month", `RM ${fmt(monthlyDebt)}`)}
          <div
            className="flex items-baseline justify-between"
            style={{ paddingTop: 8, borderTop: "1px solid var(--line-soft)" }}
          >
            <span style={{ fontSize: 13, color: "var(--t2)" }}>Debt service ratio</span>
            <span style={{ fontSize: 17, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
              {total > 0 ? `${Math.round((monthlyDebt / total) * 100)}%` : "—"}
            </span>
          </div>
        </div>
      </FormBody>
      <FormFooter primary="Save" onPrimary={save} onCancel={onClose} loading={saving} />
    </Modal>
  );
}
