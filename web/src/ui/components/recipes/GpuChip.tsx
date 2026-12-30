import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { HardwareInfo } from "../../../core/api/hardware";
import { shortGpuName } from "../../../core/api/hardware";
import { colors, font, mono, radius } from "../../theme";

const pillStyle: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 8,
  padding: "6px 12px",
  background: colors.bgSidebar,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.btn,
  fontFamily: mono,
  fontSize: font.caps,
  color: colors.textSecondary,
};

export function GpuChip({ info }: { info: HardwareInfo }) {
  const { t } = useTranslation();
  const first = info.gpus[0];
  if (!first) return null;
  return (
    <span style={pillStyle}>
      <span style={{ width: 6, height: 6, borderRadius: 999, background: colors.success }} />
      {t("recipes.gpuChip", {
        n: info.gpus.length,
        name: shortGpuName(first.name),
        gb: info.total_vram_gb,
      })}
    </span>
  );
}
