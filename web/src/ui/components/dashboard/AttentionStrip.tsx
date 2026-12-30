import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { shortGpuName } from "../../../core/api/hardware";
import type { AttentionItem } from "../../../core/lib/attention";
import { resolveErrorMessageKeys } from "../../../core/lib/errorKeys";
import { colors, font, mono, radius, sans } from "../../theme";

const tag = (danger: boolean): CSSProperties => ({
  flexShrink: 0,
  padding: "2px 8px",
  borderRadius: radius.btn,
  fontFamily: sans,
  fontSize: font.caps,
  fontWeight: 500,
  color: danger ? colors.danger : colors.warning,
  background: danger ? colors.dangerBg : colors.warningBg,
});

function Row({ item }: { item: AttentionItem }) {
  const { t } = useTranslation();
  let target: string;
  let detail: string;
  let href: string | null = null;
  if (item.kind === "deploymentFailed") {
    const d = item.deployment;
    target = d.served_model_name;
    detail = t(resolveErrorMessageKeys(d.error_key, d.error_params).headlineKey, d.error_params ?? {});
    href = "/deployments";
  } else if (item.kind === "gpuError") {
    target = t("dashboard.attention.gpus");
    detail = t(item.errorKey);
  } else {
    target = t("dashboard.gpu.name", { index: item.gpu.index, name: shortGpuName(item.gpu.name) });
    detail = t("dashboard.attention.vramFullDetail", {
      used: (item.gpu.vram_used_mb / 1024).toFixed(1),
      total: (item.gpu.vram_total_mb / 1024).toFixed(1),
    });
  }
  return (
    <li style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
      <span style={tag(item.kind !== "gpuVramFull")}>{t(`dashboard.attention.kind.${item.kind}`)}</span>
      <span style={{ fontFamily: mono, fontSize: font.body, fontWeight: 500, color: colors.textPrimary }}>
        {target}
      </span>
      <span style={{ flex: 1, minWidth: 0, fontSize: font.body, color: colors.textSecondary }}>{detail}</span>
      {href && (
        <Link to={href} style={{ fontSize: font.body, color: colors.accent }}>
          {t("dashboard.attention.view")}
        </Link>
      )}
    </li>
  );
}

export function AttentionStrip({ items }: { items: AttentionItem[] }) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  const title = t("dashboard.attention.title");
  return (
    <section
      aria-label={title}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 12,
        background: colors.card,
        border: `1px solid ${colors.border}`,
        borderLeft: `3px solid ${colors.danger}`,
        borderRadius: radius.card,
        padding: "16px 20px",
      }}
    >
      <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ fontFamily: sans, fontSize: font.lg, fontWeight: 600, color: colors.textPrimary }}>
          {title}
        </span>
        <span style={tag(true)}>{items.length}</span>
      </span>
      <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 10 }}>
        {items.map((item) => (
          <Row key={item.key} item={item} />
        ))}
      </ul>
    </section>
  );
}
