import { useTranslation } from "react-i18next";
import type { DeploymentOut } from "../../../core/api/deployments";
import { colors, font, mono, radius } from "../../theme";

export function DeploymentPicker({
  deployments,
  selectedId,
  onSelect,
  disabled,
  stoppedId = null,
}: {
  deployments: DeploymentOut[];
  stoppedId?: string | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 10,
        padding: "7px 14px",
        background: colors.bgSidebar,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.btn,
      }}
    >
      <span
        style={{
          width: 6, height: 6, borderRadius: "50%",
          background: selectedId !== null && selectedId === stoppedId ? colors.textSoft : colors.success,
        }}
      />
      <select
        aria-label={t("playground.pickerLabel")}
        value={selectedId ?? ""}
        onChange={(e) => onSelect(e.target.value)}
        disabled={disabled}
        style={{
          background: "transparent",
          border: "none",
          color: colors.textPrimary,
          fontFamily: mono,
          fontSize: font.caps,
          cursor: disabled ? "default" : "pointer",
          outline: "none",
        }}
      >
        {deployments.map((d) => (
          <option key={d.id} value={d.id} style={{ background: colors.card }}>
            {d.served_model_name}
          </option>
        ))}
      </select>
    </span>
  );
}
