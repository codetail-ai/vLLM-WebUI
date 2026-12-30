import { useTranslation } from "react-i18next";
import type { BenchmarkStatus } from "../../../core/api/benchmarks";
import { colors, font, sans } from "../../theme";

const TONES: Record<BenchmarkStatus, { fg: string; bg: string }> = {
  queued: { fg: colors.warning, bg: colors.warningBg },
  running: { fg: colors.warning, bg: colors.warningBg },
  completed: { fg: colors.success, bg: colors.successBg },
  failed: { fg: colors.danger, bg: colors.dangerBg },
  canceled: { fg: colors.textSecondary, bg: colors.bgHover },
};

export function BenchmarkStatusBadge({ status }: { status: BenchmarkStatus }) {
  const { t } = useTranslation();
  const tone = TONES[status];
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "4px 10px",
        borderRadius: 999,
        fontFamily: sans,
        fontSize: font.caps,
        fontWeight: 500,
        background: tone.bg,
        color: tone.fg,
        whiteSpace: "nowrap",
      }}
    >
      <span style={{ width: 6, height: 6, borderRadius: 999, background: tone.fg }} />
      {t(`benchmarks.status.${status}`)}
    </span>
  );
}
