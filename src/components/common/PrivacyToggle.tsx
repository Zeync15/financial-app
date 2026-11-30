import { EyeInvisibleOutlined, EyeOutlined } from "@ant-design/icons";
import { toggleAmountsHidden, useAmountsHidden } from "@/lib/privacy";

/** The eye at the top right of every page: shows or hides all amounts. */
export default function PrivacyToggle() {
  const hidden = useAmountsHidden();
  const label = hidden ? "Show amounts" : "Hide amounts";
  return (
    <button
      type="button"
      className={"icon-btn privacy-toggle" + (hidden ? " on" : "")}
      aria-label={label}
      title={label}
      onClick={toggleAmountsHidden}
    >
      {hidden ? <EyeInvisibleOutlined /> : <EyeOutlined />}
    </button>
  );
}
