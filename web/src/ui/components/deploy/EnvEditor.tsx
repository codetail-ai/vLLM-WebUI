import type { CSSProperties } from "react";
import { useState } from "react";
import { Plus, Trash } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import { colors, font, mono, radius, sans } from "../../theme";
import {
  ENV_KEY_PATTERN,
  RESERVED_ENV_KEYS,
  parseEnv,
  serializeEnv,
  type EnvRow,
} from "../../../core/lib/envVars";

const cellInput: CSSProperties = {
  padding: "6px 10px",
  background: colors.card,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.btn,
  color: colors.textPrimary,
  fontFamily: mono,
  fontSize: font.caps,
  boxSizing: "border-box",
  minWidth: 0,
};
const hint: CSSProperties = { fontFamily: sans, fontSize: font.caps, color: colors.warning };

export function EnvEditor({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (next: string) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<EnvRow[]>(() => parseEnv(value));
  const [syncedValue, setSyncedValue] = useState(value);
  if (value !== syncedValue) {
    setSyncedValue(value);
    if (serializeEnv(rows) !== value) setRows(parseEnv(value));
  }

  const commit = (next: EnvRow[]) => {
    setRows(next);
    onChange(serializeEnv(next));
  };
  const setRow = (i: number, patch: Partial<EnvRow>) =>
    commit(rows.map((row, idx) => (idx === i ? { ...row, ...patch } : row)));

  return (
    <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 8 }}>
      {rows.map((row, i) => {
        const key = row.key.trim();
        const invalid = key !== "" && !ENV_KEY_PATTERN.test(key);
        const reserved = RESERVED_ENV_KEYS.has(key);
        const duplicate = key !== "" && rows.findIndex((r) => r.key.trim() === key) !== i;
        return (
          <div key={i} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input
                aria-label={t("deploy.env.key")}
                value={row.key}
                placeholder={t("deploy.env.keyPlaceholder")}
                disabled={disabled}
                onChange={(e) => setRow(i, { key: e.target.value })}
                style={{ ...cellInput, flex: 1 }}
              />
              <input
                aria-label={t("deploy.env.value")}
                value={row.value}
                placeholder={t("deploy.env.valuePlaceholder")}
                disabled={disabled}
                onChange={(e) => setRow(i, { value: e.target.value })}
                style={{ ...cellInput, width: 120 }}
              />
              <button
                type="button"
                aria-label={t("deploy.env.remove")}
                disabled={disabled}
                onClick={() => commit(rows.filter((_, idx) => idx !== i))}
                style={{
                  background: "none",
                  border: "none",
                  cursor: disabled ? "default" : "pointer",
                  color: colors.textSecondary,
                  display: "flex",
                  padding: 4,
                }}
              >
                <Trash size={15} />
              </button>
            </div>
            {invalid && <span style={hint}>{t("deploy.env.invalidKey")}</span>}
            {reserved && <span style={hint}>{t("deploy.env.reserved")}</span>}
            {duplicate && <span style={hint}>{t("deploy.env.duplicate")}</span>}
          </div>
        );
      })}

      <button
        type="button"
        disabled={disabled}
        onClick={() => commit([...rows, { key: "", value: "" }])}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          alignSelf: "flex-start",
          background: "none",
          border: `1px dashed ${colors.border}`,
          borderRadius: radius.btn,
          padding: "6px 10px",
          cursor: disabled ? "default" : "pointer",
          color: colors.textSecondary,
          fontFamily: sans,
          fontSize: font.caps,
        }}
      >
        <Plus size={14} />
        {t("deploy.env.add")}
      </button>
    </div>
  );
}
