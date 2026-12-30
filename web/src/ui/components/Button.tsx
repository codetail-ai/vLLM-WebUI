import type { ButtonHTMLAttributes, CSSProperties, MouseEvent, ReactNode } from "react";
import { useCallback, useState } from "react";
import { Spinner } from "./Spinner";
import { colors, font, radius, sans } from "../theme";

export type ButtonVariant = "primary" | "ghost" | "danger" | "dangerSolid";

const base: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  padding: "9px 16px",
  borderRadius: radius.btn,
  fontFamily: sans,
  fontSize: font.body,
  fontWeight: 500,
  cursor: "pointer",
  border: "1px solid transparent",
};

const variants: Record<ButtonVariant, CSSProperties> = {
  primary: {
    background: colors.accent,
    color: colors.textOnDark,
    boxShadow: "0 1px 2px rgba(0, 0, 0, 0.05)",
  },
  ghost: {
    background: "transparent",
    borderColor: colors.borderStrong,
    color: colors.textPrimary,
  },
  danger: {
    background: "transparent",
    borderColor: colors.danger,
    color: colors.danger,
  },
  dangerSolid: {
    background: colors.dangerBg,
    borderColor: colors.danger,
    color: colors.danger,
  },
};

type Props = {
  variant: ButtonVariant;
  loading?: boolean;
  loadingText?: string;
  children?: ReactNode;
  onClick?: () => void | Promise<unknown>;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick">;

export function Button({
  variant,
  loading = false,
  loadingText,
  disabled = false,
  children,
  onClick,
  style,
  ...rest
}: Props) {
  const [pending, setPending] = useState(false);

  const busy = loading || pending;
  const isDisabled = disabled || busy;

  const handleClick = useCallback(async (event: MouseEvent<HTMLButtonElement>) => {
    if (isDisabled) {
      event.preventDefault();
      return;
    }
    if (!onClick) return;
    const result = onClick();
    if (!(result instanceof Promise)) return;
    setPending(true);
    try {
      await result;
    } finally {
      setPending(false);
    }
  }, [onClick, isDisabled]);

  return (
    <button
      type="button"
      {...rest}
      disabled={disabled}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={handleClick}
      style={{
        ...base,
        ...variants[variant],
        ...style,
        ...(isDisabled ? { cursor: "default", opacity: 0.5 } : null),
      }}
    >
      {busy && <Spinner />}
      {busy && loadingText ? loadingText : children}
    </button>
  );
}
