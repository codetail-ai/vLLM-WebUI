import { colors } from "../theme";

export function Switch({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      style={{
        position: "relative",
        width: 36,
        height: 20,
        flexShrink: 0,
        padding: 0,
        border: "none",
        borderRadius: 10,
        background: checked ? colors.accent : colors.border,
        cursor: disabled ? "default" : "pointer",
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <span
        style={{
          position: "absolute",
          top: 2,
          left: checked ? 18 : 2,
          width: 16,
          height: 16,
          borderRadius: "50%",
          background: colors.bgMain,
          boxShadow: "0 1px 2px rgba(0, 0, 0, 0.2)",
          transition: "left 120ms",
        }}
      />
    </button>
  );
}
