import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { DeploymentStatus } from "../../core/api/deployments";
import { colors, font, sans } from "../theme";

type Tone = { fg: string; bg: string };

const TONES: Record<DeploymentStatus, Tone> = {
  running: { fg: colors.success, bg: colors.successBg },
  stopped: { fg: colors.textSecondary, bg: colors.bgHover },
  failed: { fg: colors.danger, bg: colors.dangerBg },
  pending: { fg: colors.warning, bg: colors.warningBg },
  pulling_image: { fg: colors.warning, bg: colors.warningBg },
  starting_container: { fg: colors.warning, bg: colors.warningBg },
  checking_health: { fg: colors.warning, bg: colors.warningBg },
  stopping: { fg: colors.warning, bg: colors.warningBg },
};

const pill: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  padding: "4px 10px",
  borderRadius: 999,
  fontFamily: sans,
  fontSize: font.caps,
  fontWeight: 500,
};

export function StatusBadge({ status }: { status: DeploymentStatus }) {
  const { t } = useTranslation();
  const tone = TONES[status];
  return (
    <span style={{ ...pill, background: tone.bg, color: tone.fg }}>
      <span style={{ width: 6, height: 6, borderRadius: 999, background: tone.fg }} />
      {t(`deployments.status.${status}`)}
    </span>
  );
}
