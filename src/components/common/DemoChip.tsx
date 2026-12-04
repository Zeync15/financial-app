import { IS_DEMO } from "@/lib/demo";

/**
 * The DEMO chip after a page title, in the demo build only. Design: canvas,
 * Proposed changes row 18 and the Design page's Demo row.
 */
export default function DemoChip() {
  if (!IS_DEMO) return null;
  return (
    <span className="demo-chip" title="Sample data. What you add stays in this browser.">
      DEMO
    </span>
  );
}
