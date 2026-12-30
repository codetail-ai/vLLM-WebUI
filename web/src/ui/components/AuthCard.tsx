import { Cpu } from "@phosphor-icons/react";
import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { colors, font, mono, radius, sans } from "../theme";

export function AuthCard({
  title,
  subtitle,
  titleSize = 22,
  children,
  width = 400,
}: {
  title: string;
  subtitle?: string;
  titleSize?: number;
  children: ReactNode;
  width?: number;
}) {
  const { t } = useTranslation();
  const large = titleSize >= 26;
  return (
    <main
      style={{
        minHeight: "100dvh",
        background: colors.bgSidebar,
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr)",
        placeItems: "center",
        padding: 24,
        fontFamily: sans,
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: width,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 20,
        }}
      >
        <section
          style={{
            width: "100%",
            boxSizing: "border-box",
            background: colors.bgMain,
            border: `1px solid ${colors.border}`,
            borderRadius: radius.card,
            boxShadow: "0 8px 32px #1a1b2214",
            padding: 32,
            display: "flex",
            flexDirection: "column",
            gap: 22,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: 32,
                height: 32,
                borderRadius: radius.card,
                background: colors.accent,
              }}
            >
              <Cpu size={18} color={colors.textOnDark} />
            </span>
            <span style={{ display: "flex", flexDirection: "column", gap: 1 }}>
              <span
                style={{
                  fontFamily: sans,
                  fontSize: font.lg,
                  fontWeight: 600,
                  letterSpacing: "-0.2px",
                  color: colors.textPrimary,
                }}
              >
                {t("app.title")}
              </span>
              <span style={{ fontFamily: sans, fontSize: font.caps, color: colors.textSecondary }}>
                {t("app.subtitle")}
              </span>
            </span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <h1
              style={{
                fontWeight: 600,
                fontSize: titleSize,
                letterSpacing: large ? "-0.6px" : "-0.5px",
                color: colors.textPrimary,
                margin: 0,
              }}
            >
              {title}
            </h1>
            {subtitle && (
              <p
                style={{
                  fontSize: large ? 14 : 13,
                  lineHeight: large ? 1.5 : 1.4,
                  color: colors.textSecondary,
                  margin: 0,
                }}
              >
                {subtitle}
              </p>
            )}
          </div>
          {children}
        </section>
        <p style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary, margin: 0 }}>
          {t("app.footer", { version: __APP_VERSION__ })}
        </p>
      </div>
    </main>
  );
}

export const formStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 18,
};

export const fieldGroupStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 16,
};

export const fieldStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
};

export const labelStyle: CSSProperties = {
  fontFamily: sans,
  fontSize: font.body,
  fontWeight: 600,
  color: colors.textPrimary,
};

export const inputStyle: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "11px 14px",
  background: colors.bgSidebar,
  color: colors.textPrimary,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.btn,
  fontFamily: mono,
  fontSize: font.body,
  outline: "none",
};

export const darkButtonStyle: CSSProperties = {
  width: "100%",
  padding: "9px 16px",
  background: colors.accent,
  color: colors.textOnDark,
  border: "none",
  borderRadius: radius.btn,
  fontFamily: sans,
  fontSize: font.body,
  fontWeight: 500,
  cursor: "pointer",
  boxShadow: "0 1px 2px rgba(0, 0, 0, 0.05)",
};

export const errorStyle: CSSProperties = {
  color: colors.danger,
  fontSize: font.body,
  margin: 0,
};
