import type { CSSProperties } from "react";
import { CheckCircle, WarningCircle } from "@phosphor-icons/react";
import { useTranslation } from "react-i18next";
import type { DeployPrecheckResult, EngineImages } from "../../../core/api/deployments";
import type { OverrideValues } from "../../../core/hooks/useDeployLifecycle";
import type { OverrideFieldErrors } from "../../../core/lib/deployFields";
import { resolveErrorMessageKeys } from "../../../core/lib/errorKeys";
import { capsLabel, colors, font, mono, radius, sans } from "../../theme";
import { ErrorAlert } from "../ErrorAlert";
import { EnvEditor } from "./EnvEditor";
import { ExtraArgsEditor } from "./ExtraArgsEditor";

const sectionLabel: CSSProperties = {
  fontFamily: sans,
  ...capsLabel,
  color: colors.textSecondary,
};
const monoValue: CSSProperties = { fontFamily: mono, fontSize: font.body, color: colors.textSecondary };
const divider: CSSProperties = { height: 1, background: colors.border };
const argKey: CSSProperties = { fontFamily: mono, fontSize: font.caps, color: colors.textSecondary };
const argVal: CSSProperties = { fontFamily: mono, fontSize: font.caps, color: colors.textPrimary };
const inputStyle: CSSProperties = {
  padding: "6px 10px",
  background: colors.card,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.btn,
  color: colors.textPrimary,
  fontFamily: mono,
  fontSize: font.caps,
  width: 120,
  textAlign: "right",
};

function argPairs(args: string[]): [string, string][] {
  const pairs: [string, string][] = [];
  for (let i = 0; i < args.length; i += 1) {
    if (!args[i].startsWith("--")) continue;
    const next = args[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      pairs.push([args[i], next]);
      i += 1;
    } else {
      pairs.push([args[i], ""]);
    }
  }
  return pairs;
}

export function DeploySummaryPanel({
  recipeTitle,
  modelId,
  host,
  sizeLabel,
  check,
  engineImages,
  args,
  overrides,
  fieldErrors = {},
  defaultMaxModelLen,
  gpuUtilPlaceholder,
  locked,
  onOverridesChange,
}: {
  recipeTitle: string;
  modelId: string;
  host: string;
  sizeLabel: string | null;
  check: DeployPrecheckResult | null;
  engineImages?: EngineImages;
  args: string[];
  overrides: OverrideValues;
  fieldErrors?: OverrideFieldErrors;
  defaultMaxModelLen: string;
  gpuUtilPlaceholder: string;
  locked: boolean;
  onOverridesChange: (values: OverrideValues) => void;
}) {
  const { t } = useTranslation();
  const blocker =
    check && !check.ok && check.error_key && !check.error_key.endsWith(".vram_insufficient")
      ? resolveErrorMessageKeys(check.error_key, check.error_params)
      : null;
  const managedFlags = new Set(["--max-model-len", "--gpu-memory-utilization"]);
  const staticPairs = argPairs(args).filter(([flag]) => !managedFlags.has(flag));
  const maxLenChanged = overrides.maxModelLen !== defaultMaxModelLen;
  const set = (patch: Partial<OverrideValues>) => onOverridesChange({ ...overrides, ...patch });
  const fieldError = (field: keyof OverrideValues) => (
    <ErrorAlert errorKey={fieldErrors[field]?.key} params={fieldErrors[field]?.params} />
  );
  const imageOptions = (engineImages?.images ?? []).map((image) => ({
    value: image.default ? "" : image.tag,
    label:
      image.tag +
      (image.default ? t("deploy.image.defaultSuffix") : "") +
      (image.present ? "" : t("deploy.image.pullSuffix")),
  }));
  if (!engineImages) {
    imageOptions.push({ value: "", label: t("deploy.image.defaultSuffix").trim() });
  }
  const selectedImage = overrides.imageTag === engineImages?.default_tag ? "" : overrides.imageTag;
  if (selectedImage && !imageOptions.some((o) => o.value === selectedImage)) {
    imageOptions.push({
      value: selectedImage,
      label: selectedImage + t("deploy.image.unlistedSuffix"),
    });
  }

  return (
    <div
      style={{
        width: 360,
        flexShrink: 0,
        display: "flex",
        flexDirection: "column",
        gap: 18,
        background: colors.card,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.card,
        padding: 24,
        alignSelf: "flex-start",
      }}
    >
      <span style={sectionLabel}>{t("deploy.recipe.label")}</span>
      <span style={{ fontFamily: sans, fontSize: font.lg, fontWeight: 600, color: colors.textPrimary }}>
        {recipeTitle}
      </span>
      <span style={monoValue}>{modelId}</span>
      <div style={divider} />

      <span style={sectionLabel}>{t("deploy.target.label")}</span>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={monoValue}>
          {check
            ? t("deploy.target.gpu", { indices: check.gpu_indices.join(","), name: check.gpu_name ?? "—" })
            : "—"}
        </span>
        <label style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
          <span style={sectionLabel}>{t("deploy.target.port")}</span>
          <input
            aria-label={t("deploy.target.port")}
            value={overrides.port}
            disabled={locked}
            inputMode="numeric"
            onChange={(event) => set({ port: event.target.value })}
            style={{ ...inputStyle, width: 70 }}
          />
        </label>
      </div>
      {fieldError("port")}
      <label style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <span style={sectionLabel}>{t("deploy.image.label")}</span>
        <select
          aria-label={t("deploy.image.label")}
          value={selectedImage}
          disabled={locked}
          onChange={(event) => set({ imageTag: event.target.value })}
          style={{ ...inputStyle, width: 200, textAlign: "left" }}
        >
          {imageOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {check && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "10px 12px",
            borderRadius: radius.btn,
            background: check.ok ? colors.successBg : colors.dangerBg,
          }}
        >
          {check.ok ? (
            <CheckCircle size={15} weight="fill" color={colors.success} />
          ) : (
            <WarningCircle size={15} weight="fill" color={colors.danger} />
          )}
          <span
            style={{
              fontFamily: sans,
              fontSize: font.caps,
              fontWeight: 500,
              color: check.ok ? colors.success : colors.danger,
            }}
          >
            {blocker ? (
              <>
                {t(blocker.headlineKey, check.error_params ?? {})}
                <span style={{ display: "block", marginTop: 4, fontWeight: 400, lineHeight: 1.5 }}>
                  {t(blocker.bodyKey, check.error_params ?? {})}
                </span>
              </>
            ) : (
              t(check.ok ? "deploy.vramCheck.passed" : "deploy.vramCheck.failed", {
                required: check.vram_required_gb,
                free: check.vram_free_gb,
              })
            )}
          </span>
        </div>
      )}
      {check?.warnings?.map((warning) => (
        <div
          key={`${warning.key}-${warning.params.gpu ?? ""}`}
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 8,
            padding: "10px 12px",
            borderRadius: radius.btn,
            background: colors.warningBg,
          }}
        >
          <WarningCircle size={15} weight="fill" color={colors.warning} style={{ flexShrink: 0 }} />
          <span style={{ fontFamily: sans, fontSize: font.caps, lineHeight: 1.5, color: colors.warning }}>
            {t(warning.key, { suggested: "—", ...warning.params })}
          </span>
        </div>
      ))}
      <div style={divider} />

      <span style={sectionLabel}>{t("deploy.source.label")}</span>
      <div style={{ display: "flex", justifyContent: "space-between" }}>
        <span style={monoValue}>{host}</span>
        {sizeLabel && <span style={monoValue}>{sizeLabel}</span>}
      </div>
      <div style={divider} />

      <span style={sectionLabel}>{t("deploy.args.label")}</span>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {staticPairs.map(([flag, value]) => (
          <div key={flag} style={{ display: "flex", justifyContent: "space-between" }}>
            <span style={argKey}>{flag}</span>
            <span style={argVal}>{value || "—"}</span>
          </div>
        ))}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={argKey}>{t("deploy.maxModelLen")}</span>
          <input
            aria-label={t("deploy.maxModelLen")}
            value={overrides.maxModelLen}
            disabled={locked}
            inputMode="numeric"
            onChange={(event) => set({ maxModelLen: event.target.value })}
            style={inputStyle}
          />
        </div>
        {fieldError("maxModelLen")}
        {maxLenChanged && !locked && (
          <span style={{ fontFamily: sans, fontSize: font.caps, color: colors.warning }}>
            {t("deploy.maxLenWarning")}
          </span>
        )}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={argKey}>{t("deploy.servedModelName")}</span>
          <input
            aria-label={t("deploy.servedModelName")}
            value={overrides.servedModelName}
            disabled={locked}
            onChange={(event) => set({ servedModelName: event.target.value })}
            style={{ ...inputStyle, width: 160 }}
          />
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={argKey}>{t("deploy.gpuMemoryUtilization")}</span>
          <input
            aria-label={t("deploy.gpuMemoryUtilization")}
            value={overrides.gpuMemoryUtilization}
            placeholder={gpuUtilPlaceholder}
            disabled={locked}
            inputMode="decimal"
            onChange={(event) => set({ gpuMemoryUtilization: event.target.value })}
            style={inputStyle}
          />
        </div>
        {fieldError("gpuMemoryUtilization")}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <span style={argKey}>{t("deploy.startupTimeout")}</span>
          <input
            aria-label={t("deploy.startupTimeout")}
            value={overrides.startupTimeoutMinutes}
            placeholder={t("deploy.startupTimeoutPlaceholder")}
            disabled={locked}
            inputMode="numeric"
            onChange={(event) => set({ startupTimeoutMinutes: event.target.value })}
            style={inputStyle}
          />
        </div>
        {fieldError("startupTimeoutMinutes")}
        <details style={{ marginTop: 4 }}>
          <summary style={{ ...argKey, cursor: "pointer" }}>{t("deploy.extraArgs")}</summary>
          <ExtraArgsEditor
            key={modelId}
            value={overrides.extraArgs}
            onChange={(next) => set({ extraArgs: next })}
            disabled={locked}
          />
        </details>
        <details>
          <summary style={{ ...argKey, cursor: "pointer" }}>{t("deploy.env.label")}</summary>
          <EnvEditor
            key={modelId}
            value={overrides.env}
            onChange={(next) => set({ env: next })}
            disabled={locked}
          />
        </details>
      </div>
    </div>
  );
}
