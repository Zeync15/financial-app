import { Switch } from "antd";
import { setPrivacySetting, usePrivacySettings, type PrivacySettings as Settings } from "@/lib/privacy";
import { useIsMobile } from "@/hooks/useIsMobile";

/** The two hide-amounts settings, saved on this device. */
export default function PrivacySettings() {
  const settings = usePrivacySettings();
  const isMobile = useIsMobile();
  const rows: { key: keyof Settings; label: string; hint: string }[] = [
    {
      key: "hideOnOpen",
      label: "Hide amounts when the app opens",
      hint: "Every visit starts with RM ••••. Tap the eye to see them.",
    },
    {
      key: "hideOnLeave",
      label: "Hide again when I leave the app",
      hint: isMobile
        ? "Switching apps or locking the phone hides them again."
        : "Switching to another tab or window hides them again.",
    },
  ];
  return (
    <div className="privacy-settings">
      {rows.map((r) => (
        <label key={r.key} className="privacy-row">
          <span className="privacy-text">
            <span className="privacy-lbl">{r.label}</span>
            <span className="privacy-hint">{r.hint}</span>
          </span>
          <Switch
            checked={settings[r.key]}
            onChange={(v) => setPrivacySetting(r.key, v)}
            aria-label={r.label}
          />
        </label>
      ))}
    </div>
  );
}
