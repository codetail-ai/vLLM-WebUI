import { Gauge, Pulse, Rocket } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { colors, font, radius, sans } from "../theme";
import { AuthCard, darkButtonStyle } from "./AuthCard";

const FEATURES = [
  { key: "deploy", icon: <Rocket size={16} /> },
  { key: "monitor", icon: <Pulse size={16} /> },
  { key: "benchmark", icon: <Gauge size={16} /> },
] as const;

function Feature({ icon, title, desc }: { icon: ReactNode; title: string; desc: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
      <span
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          width: 32,
          height: 32,
          borderRadius: radius.btn,
          background: colors.bgSidebar,
          border: `1px solid ${colors.border}`,
          color: colors.textPrimary,
        }}
      >
        {icon}
      </span>
      <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span
          style={{ fontFamily: sans, fontSize: font.body, fontWeight: 600, color: colors.textPrimary }}
        >
          {title}
        </span>
        <span style={{ fontFamily: sans, fontSize: font.caps, color: colors.textSecondary }}>{desc}</span>
      </span>
    </div>
  );
}

export function SetupWelcome({ onContinue }: { onContinue: () => void }) {
  const { t } = useTranslation();
  return (
    <AuthCard
      title={t("setup.welcomeTitle")}
      subtitle={t("setup.welcomeSubtitle")}
      titleSize={26}
      width={420}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {FEATURES.map((f) => (
          <Feature
            key={f.key}
            icon={f.icon}
            title={t(`setup.features.${f.key}.title`)}
            desc={t(`setup.features.${f.key}.desc`)}
          />
        ))}
      </div>
      <button type="button" style={darkButtonStyle} onClick={onContinue}>
        {t("setup.welcomeCta")}
      </button>
    </AuthCard>
  );
}
