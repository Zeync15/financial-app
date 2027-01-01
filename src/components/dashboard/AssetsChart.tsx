import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import dayjs from "dayjs";
import { MASK, amountsHidden } from "@/lib/privacy";

const LINE = "var(--accent)";
const ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

export interface AssetsPoint {
  /** The record's id, or "now" for today's figure. */
  id: string;
  date: string;
  total: number;
}

// A round number of ringgit between grid lines, about three to the top.
function gridStep(top: number): number {
  const raw = top / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= raw)!;
}

/**
 * Liquid assets over time: a dot for every record, spaced by date, and a dashed
 * stretch to today's figure. Point or tab to a dot for its date and amount, or
 * tap or slide a finger along the chart; only a mouse or key press opens a record.
 */
export default function AssetsChart({
  points,
  selectedId,
  onPick,
  height,
}: {
  /** Oldest first. */
  points: AssetsPoint[];
  selectedId?: string;
  onPick: (id: string) => void;
  height: number;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  // Whether the last press was a finger: it picks by position, not by dot.
  const touch = useRef(false);
  // A finger has no "leave", so the figure stays up until a press elsewhere.
  useEffect(() => {
    if (!hover) return;
    const close = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setHover(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [hover]);
  if (points.length < 2) return null;
  const hidden = amountsHidden();

  const x0 = ms(points[0]!.date);
  const span = Math.max(1, ms(points[points.length - 1]!.date) - x0);
  const top = Math.max(1, ...points.map((p) => p.total));
  const step = gridStep(top);
  const max = Math.ceil(top / step) * step;
  const placed = points.map((p) => ({
    ...p,
    x: ((ms(p.date) - x0) / span) * 100,
    y: 100 - (Math.max(0, p.total) / max) * 100,
  }));
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  // Dots close together share the space between them, so each can be picked.
  const gapAt = (i: number) =>
    Math.min(
      i > 0 ? placed[i]!.x - placed[i - 1]!.x : 100,
      i < placed.length - 1 ? placed[i + 1]!.x - placed[i]!.x : 100,
    );

  const path = (ps: typeof placed) =>
    ps.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(" ");
  const hasNow = placed[placed.length - 1]!.id === "now";
  const saved = hasNow ? placed.slice(0, -1) : placed;

  const day = (p: AssetsPoint) => (p.id === "now" ? "Now" : dayjs(p.date).format("D MMM YYYY"));
  const money = (n: number) =>
    `${n < 0 ? "− " : ""}RM ${hidden ? MASK : Math.abs(n).toLocaleString("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const left = hidden ? 6 : 44;
  const tip = placed.find((p) => p.id === hover);

  // Show the dot nearest the finger, left to right.
  const pickNearest = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse") return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 100;
    setHover(placed.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a)).id);
  };

  return (
    <div>
      <div
        ref={box}
        style={{
          position: "relative",
          height,
          margin: `20px 10px 0 ${left}px`,
          // Sideways follows the finger; up and down still scrolls the page.
          touchAction: "pan-y",
          userSelect: "none",
          WebkitUserSelect: "none",
        }}
        onPointerDown={(e) => {
          touch.current = e.pointerType !== "mouse";
          pickNearest(e);
        }}
        onPointerMove={pickNearest}
      >
        {ticks.map((t) => (
          <div
            key={t}
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              top: `${100 - (t / max) * 100}%`,
              borderTop: "1px solid var(--line-soft)",
            }}
          >
            {!hidden && (
              <span
                style={{
                  position: "absolute",
                  right: "100%",
                  top: -9,
                  marginRight: 10,
                  fontSize: 11,
                  color: "var(--t2)",
                  whiteSpace: "nowrap",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {t >= 1e6 ? `${t / 1e6}m` : t >= 1000 ? `${t / 1000}k` : t}
              </span>
            )}
          </div>
        ))}
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", overflow: "visible" }}
        >
          <path d={path(saved)} fill="none" stroke={LINE} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          {hasNow && (
            <path d={path(placed.slice(-2))} fill="none" stroke={LINE} strokeWidth={2} strokeDasharray="5 5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          )}
        </svg>
        {placed.map((p, i) => {
          const size = p.id === selectedId ? 16 : 10;
          return (
            <button
              key={p.id}
              type="button"
              className="nw-pt"
              aria-label={`${day(p)}, ${hidden ? "amount hidden" : money(p.total)}`}
              style={{ left: `${p.x}%`, top: `${p.y}%`, width: `clamp(12px, ${gapAt(i).toFixed(2)}%, 44px)` }}
              onClick={(e) => {
                // detail is 0 for a key press, which always opens.
                if (touch.current && e.detail > 0) return;
                if (p.id === "now") setHover("now");
                else onPick(p.id);
              }}
              onPointerEnter={(e) => e.pointerType === "mouse" && setHover(p.id)}
              onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)}
              onFocus={(e) => e.currentTarget.matches(":focus-visible") && setHover(p.id)}
              onBlur={() => !touch.current && setHover(null)}
            >
              <span
                style={{
                  width: size,
                  height: size,
                  borderRadius: "50%",
                  background: p.id === "now" ? "var(--panel)" : LINE,
                  border: `2px solid ${LINE}`,
                  boxShadow: "0 0 0 2px var(--panel)",
                }}
              />
            </button>
          );
        })}
        {tip && (
          <div
            style={{
              position: "absolute",
              left: `${tip.x}%`,
              top: `${tip.y}%`,
              // Kept inside the card at both ends, and under a dot near the top.
              transform: `translate(${tip.x < 25 ? "-10%" : tip.x > 75 ? "-90%" : "-50%"}, ${tip.y < 35 ? "16px" : "calc(-100% - 14px)"})`,
              zIndex: 3,
              pointerEvents: "none",
              padding: "7px 11px",
              borderRadius: 8,
              background: "#252d36",
              border: "1px solid var(--line)",
              whiteSpace: "nowrap",
            }}
          >
            <div style={{ fontSize: 11.5, color: "var(--t2)" }}>{day(tip)}</div>
            <div style={{ fontSize: 13.5, fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{money(tip.total)}</div>
          </div>
        )}
      </div>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          margin: `10px 0 0 ${left}px`,
          fontSize: 11.5,
          color: "var(--t2)",
        }}
      >
        <span>{day(placed[0]!)}</span>
        <span>{day(placed[placed.length - 1]!)}</span>
      </div>
    </div>
  );
}
