import type { CSSProperties } from "react";
import { useState } from "react";
import { Plus, Trash } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import { colors, font, mono, radius, sans } from "../../theme";
import {
  VLLM_FLAG_CATALOG,
  RESERVED_FLAGS,
  catalogFor,
  parseArgs,
  serializeArgs,
  type ArgRow,
} from "../../../core/lib/vllmFlags";

const FLAG_LIST_ID = "vllm-flag-suggestions";

const cellInput: CSSProperties = {
  padding: "6px 10px",
  background: colors.card,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.btn,
  color: colors.textPrimary,
  fontFamily: mono,
  fontSize: font.caps,
  boxSizing: "border-box",
};

export function ExtraArgsEditor({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (next: string) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<ArgRow[]>(() => parseArgs(value));
  const [syncedValue, setSyncedValue] = useState(value);
  if (value !== syncedValue) {
    setSyncedValue(value);
    if (serializeArgs(rows) !== value) setRows(parseArgs(value));
  }

  const commit = (next: ArgRow[]) => {
    setRows(next);
    onChange(serializeArgs(next));
  };
  const setRow = (i: number, patch: Partial<ArgRow>) =>
    commit(rows.map((row, idx) => (idx === i ? { ...row, ...patch } : row)));
  const addRow = () => commit([...rows, { flag: "", value: "" }]);
  const removeRow = (i: number) => commit(rows.filter((_, idx) => idx !== i));

  return (
    <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 8 }}>
      <datalist id={FLAG_LIST_ID}>
        {VLLM_FLAG_CATALOG.map((entry) => (
          <option key={entry.flag} value={entry.flag} label={t(entry.descriptionKey)} />
        ))}
      </datalist>

      {rows.map((row, i) => {
        const entry = catalogFor(row.flag);
        const kind = entry?.value.kind ?? "text";
        const reserved = RESERVED_FLAGS.has(row.flag);
        const duplicate = rows.findIndex((r) => r.flag === row.flag) !== i && row.flag !== "";
        const valueListId = kind === "enum" ? `vllm-vals-${i}` : undefined;
        return (
          <div key={i} data-arg-row style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input
                aria-label={t("deploy.argFlag")}
                list={FLAG_LIST_ID}
                value={row.flag}
                placeholder={t("deploy.argFlagPlaceholder")}
                disabled={disabled}
                onChange={(e) => setRow(i, { flag: e.target.value })}
                style={{ ...cellInput, flex: 1 }}
              />
              {kind !== "bool" && (
                <>
                  <input
                    aria-label={t("deploy.argValue")}
                    list={valueListId}
                    value={row.value}
                    placeholder={t("deploy.argValuePlaceholder")}
                    disabled={disabled}
                    inputMode={kind === "int" ? "numeric" : undefined}
                    onChange={(e) => setRow(i, { value: e.target.value })}
                    style={{ ...cellInput, width: 120 }}
                  />
                  {valueListId && entry?.value.kind === "enum" && (
                    <datalist id={valueListId}>
                      {entry.value.options.map((opt) => (
                        <option key={opt} value={opt} />
                      ))}
                    </datalist>
                  )}
                </>
              )}
              <button
                type="button"
                aria-label={t("deploy.removeArg")}
                disabled={disabled}
                onClick={() => removeRow(i)}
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
            {reserved && (
              <span style={{ fontFamily: sans, fontSize: font.caps, color: colors.warning }}>
                {t("deploy.managedFlagWarning")}
              </span>
            )}
            {duplicate && (
              <span style={{ fontFamily: sans, fontSize: font.caps, color: colors.warning }}>
                {t("deploy.duplicateFlagWarning")}
              </span>
            )}
          </div>
        );
      })}

      <button
        type="button"
        disabled={disabled}
        onClick={addRow}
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
        {t("deploy.addArg")}
      </button>
    </div>
  );
}
