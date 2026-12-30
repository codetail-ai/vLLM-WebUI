import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import {
  CaretUpDown,
  Cpu,
  Gear,
  type Icon,
  Info,
  SignOut,
  User,
} from "@phosphor-icons/react";
import { type CSSProperties, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useAccountMenu } from "../../core/hooks/useAccountMenu";
import { confirmDiscardUnsaved } from "../lib/useUnsavedChangesGuard";
import { capsLabel, colors, focusRing, font, mono, radius, sans } from "../theme";

const ABOUT_URL = "https://github.com/codetail-ai/vLLM-WebUI";

function MenuItem({
  icon: ItemIcon,
  label,
  onSelect,
  danger = false,
}: {
  icon: Icon;
  label: string;
  onSelect: () => void;
  danger?: boolean;
}) {
  const [highlighted, setHighlighted] = useState(false);
  const color = danger ? colors.danger : colors.textPrimary;
  return (
    <DropdownMenu.Item
      onSelect={onSelect}
      onFocus={() => setHighlighted(true)}
      onBlur={() => setHighlighted(false)}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "9px 10px",
        borderRadius: radius.btn,
        fontFamily: sans,
        fontSize: font.body,
        color,
        background: highlighted ? (danger ? colors.dangerBg : colors.bgHover) : "transparent",
        transition: "background 150ms ease, color 150ms ease",
        outline: "none",
        cursor: "pointer",
      }}
    >
      <ItemIcon size={16} color={color} />
      {label}
    </DropdownMenu.Item>
  );
}

const dividerStyle: CSSProperties = {
  height: 1,
  margin: "2px 0",
  background: colors.border,
};

function Avatar({
  size,
  iconSize,
  showStatus = false,
}: {
  size: number;
  iconSize: number;
  showStatus?: boolean;
}) {
  return (
    <span
      style={{
        position: "relative",
        flexShrink: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: size,
        height: size,
        borderRadius: size / 2,
        background: colors.accent,
      }}
    >
      <User size={iconSize} color={colors.textOnDark} />
      {showStatus && (
        <span
          style={{
            position: "absolute",
            right: -2,
            bottom: -2,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: 12,
            height: 12,
            borderRadius: 999,
            background: colors.bgSidebar,
          }}
        >
          <span
            style={{ width: 8, height: 8, borderRadius: 4, background: colors.success }}
          />
        </span>
      )}
    </span>
  );
}

function AccountLabel({ username }: { username: string }) {
  return (
    <span
      style={{
        flex: 1,
        minWidth: 0,
        fontFamily: sans,
        fontSize: font.body,
        fontWeight: 600,
        letterSpacing: "-0.1px",
        color: colors.textPrimary,
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
      }}
    >
      {username}
    </span>
  );
}

export function AccountMenu() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [focused, setFocused] = useState(false);
  const { username, hardwareLoaded, gpu, actions } = useAccountMenu();

  const displayName = username ?? "—";
  const gpuLabel = !hardwareLoaded
    ? "—"
    : gpu
      ? t("hardware.hostGpu", { n: gpu.count, name: gpu.name, gb: gpu.totalVramGb })
      : t("hardware.no_gpu.short");

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        aria-label={t("account.menuLabel")}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 10,
          width: "100%",
          boxSizing: "border-box",
          padding: "8px 10px",
          borderRadius: radius.card,
          background: colors.bgMain,
          border: `1px solid ${colors.border}`,
          transition: "border-color 150ms ease, box-shadow 150ms ease",
          outline: "none",
          cursor: "pointer",
          textAlign: "left",
          ...(focused ? focusRing : null),
        }}
      >
        <Avatar size={32} iconSize={16} showStatus />
        <AccountLabel username={displayName} />
        <CaretUpDown size={16} color={colors.textSecondary} />
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="top"
          align="start"
          sideOffset={8}
          style={{
            boxSizing: "border-box",
            width: 240,
            padding: 6,
            display: "flex",
            flexDirection: "column",
            gap: 2,
            background: colors.bgMain,
            border: `1px solid ${colors.border}`,
            borderRadius: radius.card,
            boxShadow: "0 8px 24px -4px rgba(28, 28, 28, 0.14)",
            zIndex: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 8px 10px" }}>
            <Avatar size={34} iconSize={18} />
            <AccountLabel username={displayName} />
          </div>

          <div style={dividerStyle} />

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 5,
              padding: "8px 10px",
            }}
          >
            <span
              style={{
                fontFamily: sans,
                ...capsLabel,
                color: colors.textSecondary,
              }}
            >
              {t("nav.hostGpu")}
            </span>
            <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <Cpu size={14} color={colors.textSecondary} />
              <span
                style={{
                  fontFamily: mono,
                  fontSize: font.caps,
                  fontWeight: 500,
                  color: colors.textPrimary,
                }}
              >
                {gpuLabel}
              </span>
            </span>
          </div>

          <div style={dividerStyle} />

          <MenuItem
            icon={Gear}
            label={t("account.settings")}
            onSelect={() => navigate("/settings")}
          />
          <MenuItem
            icon={Info}
            label={t("account.about")}
            onSelect={() => window.open(ABOUT_URL, "_blank", "noopener,noreferrer")}
          />

          <div style={dividerStyle} />

          <MenuItem
            icon={SignOut}
            label={t("nav.logout")}
            onSelect={() => {
              if (confirmDiscardUnsaved()) actions.logout();
            }}
            danger
          />
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
