import { Eye, EyeSlash } from "@phosphor-icons/react";
import { type CSSProperties, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { colors, fieldIcon, fieldIconInset, focusRing } from "../theme";

export function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  autoFocus,
  required,
  inputStyle,
  leadingIcon,
  trailingIcon,
  iconColor = colors.textSecondary,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  autoFocus?: boolean;
  required?: boolean;
  inputStyle: CSSProperties;
  leadingIcon?: ReactNode;
  trailingIcon?: ReactNode;
  iconColor?: string;
}) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const [focused, setFocused] = useState(false);

  return (
    <div style={{ position: "relative" }}>
      {leadingIcon && <span style={fieldIcon}>{leadingIcon}</span>}
      <input
        id={id}
        type={visible ? "text" : "password"}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        required={required}
        style={{
          ...inputStyle,
          paddingRight: trailingIcon ? 66 : 44,
          ...(leadingIcon ? fieldIconInset : null),
          ...(focused ? focusRing : null),
        }}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      {trailingIcon && (
        <span
          style={{
            position: "absolute",
            right: 42,
            top: "50%",
            transform: "translateY(-50%)",
            display: "flex",
            color: colors.textSecondary,
            pointerEvents: "none",
          }}
        >
          {trailingIcon}
        </span>
      )}
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? t("password.hide") : t("password.show")}
        style={{
          position: "absolute",
          right: 16,
          top: "50%",
          transform: "translateY(-50%)",
          display: "flex",
          padding: 0,
          background: "transparent",
          border: "none",
          color: iconColor,
          cursor: "pointer",
        }}
      >
        {visible ? <EyeSlash size={15} /> : <Eye size={15} />}
      </button>
    </div>
  );
}
