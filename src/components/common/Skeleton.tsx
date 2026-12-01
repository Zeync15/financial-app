// Loading skeletons: grey blocks at the size of what replaces them, with a
// soft light sweeping across (`.sk` in index.css). Pages keep their real
// title, buttons, tabs and labels on screen and swap only the data parts for
// these, so nothing moves when the data lands. Design: canvas row 16.
import type { CSSProperties, ReactNode } from "react";

type Len = number | string;

/**
 * One grey block. `round` makes it a circle (icons). `inline` sits it in a
 * line of text: put it in the element the real figure goes in, give `h` in
 * em, and the line keeps the figure's exact height.
 */
export function Sk({
  w,
  h,
  round,
  inline,
  style,
}: {
  w: Len;
  h: Len;
  round?: boolean;
  inline?: boolean;
  style?: CSSProperties;
}) {
  return (
    <span
      className={round ? "sk c" : "sk"}
      style={{
        width: w,
        height: h,
        ...(inline ? { display: "inline-block", verticalAlign: "middle" } : null),
        ...style,
      }}
    />
  );
}

/** Marks a loading region for screen readers. */
export function Busy({ children, style }: { children: ReactNode; style?: CSSProperties }) {
  return (
    <div aria-busy="true" aria-label="Loading" style={style}>
      {children}
    </div>
  );
}

// Widths cycled so neighbouring rows don't look identical.
const W1 = ["56%", "44%", "52%", "36%", "48%", "40%"];
const W2 = ["34%", "28%", "38%", "24%", "30%", "26%"];
const W3 = [84, 72, 64, 90, 76, 68];

/** A list row: icon circle, a name over a second line, an amount on the right. */
export function SkRow({ avatar = 36, i = 0, first }: { avatar?: number; i?: number; first?: boolean }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "12px 18px",
        borderTop: first ? "none" : "1px solid var(--line-soft)",
      }}
    >
      <Sk w={avatar} h={avatar} round />
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 7 }}>
        <Sk w={W1[i % W1.length]} h={13} />
        <Sk w={W2[i % W2.length]} h={10} />
      </div>
      <Sk w={W3[i % W3.length]} h={14} />
    </div>
  );
}

/**
 * Rows in groups, each under a header strip: the Dashboard's account groups
 * (`grp-head`) or the Transactions days (`day-head`). Not wrapped in a panel.
 */
export function SkGroups({
  groups,
  head,
  avatar = 36,
}: {
  groups: number[];
  head: "grp-head" | "day-head";
  avatar?: number;
}) {
  let n = 0;
  return (
    <>
      {groups.map((count, g) => (
        <div key={g}>
          <div className={head} style={head === "grp-head" ? { borderTop: "1px solid var(--line-soft)" } : undefined}>
            <Sk w={[96, 78, 84, 64][g % 4]} h={11} />
            <Sk w={80} h={13} />
          </div>
          {Array.from({ length: count }, (_, r) => (
            <SkRow key={r} avatar={avatar} i={n++} first={r === 0} />
          ))}
        </div>
      ))}
    </>
  );
}

/** A panel of plain rows (no group headers). */
export function SkListPanel({ rows = 5, avatar = 36 }: { rows?: number; avatar?: number }) {
  return (
    <div className="panel" style={{ overflow: "hidden" }}>
      {Array.from({ length: rows }, (_, i) => (
        <SkRow key={i} avatar={avatar} i={i} first={i === 0} />
      ))}
    </div>
  );
}

/** A summary panel: a label, a big number, then a progress bar. */
export function SkSummary() {
  return (
    <div className="panel" style={{ padding: "18px 20px" }}>
      <Sk w={128} h={11} />
      <Sk w="62%" h={28} style={{ margin: "10px 0 15px" }} />
      <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 9 }}>
        <Sk w={78} h={10} />
        <Sk w={112} h={10} />
      </div>
      <Sk w="100%" h={6} />
    </div>
  );
}

/** A panel of label–value lines. */
export function SkLines({ count = 3 }: { count?: number }) {
  return (
    <div className="panel" style={{ padding: "18px 20px" }}>
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            paddingBottom: i < count - 1 ? 13 : 0,
            marginBottom: i < count - 1 ? 13 : 0,
            borderBottom: i < count - 1 ? "1px solid var(--line-soft)" : "none",
          }}
        >
          <Sk w={[110, 96, 124, 88][i % 4]} h={12} />
          <Sk w={[84, 72, 64, 90][i % 4]} h={13} />
        </div>
      ))}
    </div>
  );
}

/** A card like a loan, an instalment, a recurring rule or a holding. */
export function SkCard({ i = 0 }: { i?: number }) {
  return (
    <div className="panel" style={{ padding: "16px 18px", marginBottom: 12 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <Sk w={40} h={40} round />
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 7 }}>
          <Sk w={W1[i % W1.length]} h={14} />
          <Sk w={["62%", "54%", "68%"][i % 3]} h={10} />
        </div>
        <Sk w={W3[i % W3.length]} h={15} />
      </div>
      <Sk w="100%" h={6} style={{ margin: "16px 0 12px" }} />
      <div style={{ display: "flex", gap: 18 }}>
        <Sk w={90} h={10} />
        <Sk w={70} h={10} />
        <Sk w={80} h={10} />
      </div>
    </div>
  );
}

/**
 * A summary rail beside a column of cards (desktop), or stacked (phone):
 * Loans, Instalments, Recurring, Retirement and Investments.
 */
export function RailCardsSkeleton({
  isMobile,
  railWidth = 320,
  cards = 3,
}: {
  isMobile: boolean;
  railWidth?: number;
  cards?: number;
}) {
  const list = (
    <div>
      {Array.from({ length: cards }, (_, i) => (
        <SkCard key={i} i={i} />
      ))}
    </div>
  );
  return (
    <Busy
      style={
        isMobile
          ? { display: "flex", flexDirection: "column", gap: 14 }
          : { display: "grid", gridTemplateColumns: `${railWidth}px minmax(0, 1fr)`, gap: 16, alignItems: "start" }
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <SkSummary />
        {!isMobile && <SkLines />}
      </div>
      {list}
    </Busy>
  );
}
