import {
  BookOpen,
  ChartBar,
  ChatCircle,
  Cpu,
  Gauge,
  type Icon,
  Stack,
} from "@phosphor-icons/react";
import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { NavLink } from "react-router-dom";
import { capsLabel, colors, font, radius, sans } from "../theme";
import { AccountMenu } from "./AccountMenu";

const TOP_ITEMS: { key: string; icon: Icon; to: string }[] = [
  { key: "dashboard", icon: Gauge, to: "/" },
  { key: "recipes", icon: BookOpen, to: "/recipes" },
  { key: "deployments", icon: Stack, to: "/deployments" },
  { key: "playground", icon: ChatCircle, to: "/playground" },
  { key: "benchmarks", icon: ChartBar, to: "/benchmarks" },
];

const navItemBase: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  padding: "9px 12px",
  borderRadius: radius.btn,
  fontFamily: sans,
  fontSize: font.body,
  textDecoration: "none",
  transition: "background 150ms ease, color 150ms ease",
};

function activeStyle(isActive: boolean): CSSProperties {
  return {
    ...navItemBase,
    background: isActive ? colors.bgHover : "transparent",
    color: isActive ? colors.textPrimary : colors.textSecondary,
    fontWeight: isActive ? 600 : 400,
  };
}

function NavItem({ item }: { item: { key: string; icon: Icon; to: string } }) {
  const { t } = useTranslation();
  const { icon: ItemIcon, to, key } = item;
  return (
    <NavLink to={to} end={to === "/"} style={({ isActive }) => activeStyle(isActive)}>
      {({ isActive }) => (
        <>
          <ItemIcon size={16} weight={isActive ? "bold" : "regular"} />
          {t(`nav.${key}`)}
        </>
      )}
    </NavLink>
  );
}

export function Sidebar() {
  const { t } = useTranslation();

  return (
    <aside
      style={{
        width: 260,
        boxSizing: "border-box",
        flexShrink: 0,
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 12,
        background: colors.bgSidebar,
        borderRight: `1px solid ${colors.border}`,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: 8 }}>
          <span
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 28,
              height: 28,
              borderRadius: radius.card,
              background: colors.accent,
            }}
          >
            <Cpu size={16} color={colors.textOnDark} />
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
            <span
              style={{
                fontFamily: sans,
                fontSize: font.caps,
                letterSpacing: "0.2px",
                color: colors.textSecondary,
              }}
            >
              {t("app.subtitle")}
            </span>
          </span>
        </div>
        <nav style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span
            style={{
              padding: "8px 12px 6px",
              fontFamily: sans,
              ...capsLabel,
              color: colors.textSecondary,
            }}
          >
            {t("nav.section")}
          </span>
          {TOP_ITEMS.map((item) => (
            <NavItem key={item.key} item={item} />
          ))}
        </nav>
      </div>
      <AccountMenu />
    </aside>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        minHeight: "100dvh",
        display: "flex",
        background: colors.bgMain,
        color: colors.textPrimary,
        fontFamily: sans,
      }}
    >
      <Sidebar />
      <div style={{ flex: 1, minWidth: 0 }}>{children}</div>
    </div>
  );
}
