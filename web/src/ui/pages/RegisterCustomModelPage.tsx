import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import type { CustomModelSource } from "../../core/api/recipes";
import { useRegisterCustomModel } from "../../core/hooks/useRegisterCustomModel";
import { translateErrorKey } from "../../core/i18n/errors";
import { defaultFilters, filtersToParams } from "../../core/lib/filter";
import { Button } from "../components/Button";
import { AppShell } from "../components/Sidebar";
import { capsLabel, colors, font, mono, radius, sans } from "../theme";

const inputStyle: CSSProperties = {
  boxSizing: "border-box",
  width: "100%",
  padding: "9px 12px",
  background: colors.card,
  color: colors.textPrimary,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.btn,
  fontFamily: mono,
  fontSize: font.body,
};

const hintText: CSSProperties = { margin: 0, fontSize: font.caps, color: colors.textSecondary };

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <span style={{ fontFamily: sans, ...capsLabel, color: colors.textSecondary }}>{label}</span>
      {children}
    </label>
  );
}

const SOURCES: { value: CustomModelSource; labelKey: string }[] = [
  { value: "hf", labelKey: "recipes.register.sourceHf" },
  { value: "modelscope", labelKey: "recipes.register.sourceModelscope" },
  { value: "local", labelKey: "recipes.register.sourceLocal" },
];

export default function RegisterCustomModelPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const backToCustom = () =>
    navigate(`/recipes?${filtersToParams({ ...defaultFilters, view: "custom" })}`);
  const {
    form, canSubmit, isPending, errorKey, duplicateId, weightCheck, isChecking, checkErrorKey,
    actions,
  } = useRegisterCustomModel(backToCustom);
  const local = form.source === "local";

  const openExisting = (id: string) => {
    const view = id.startsWith("custom/") ? "custom" : "recipes";
    navigate(`/recipes?${filtersToParams({ ...defaultFilters, search: id, view })}`);
  };

  return (
    <AppShell>
      <header
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 3,
          padding: "14px 32px",
          borderBottom: `1px solid ${colors.border}`,
        }}
      >
        <h1 style={{ fontWeight: 600, fontSize: font.title, margin: 0, color: colors.textPrimary }}>
          {t("recipes.register.title")}
        </h1>
        <span style={{ fontSize: font.caps, color: colors.textSecondary }}>
          {t("recipes.register.subtitle")}
        </span>
      </header>
      <main style={{ padding: "24px 32px 32px" }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void actions.submit();
          }}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 20,
            maxWidth: 640,
            background: colors.card,
            border: `1px solid ${colors.border}`,
            borderRadius: radius.card,
            padding: 24,
          }}
        >
          <fieldset style={{ border: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
            <legend style={{ fontFamily: sans, ...capsLabel, color: colors.textSecondary, marginBottom: 8 }}>
              {t("recipes.register.source")}
            </legend>
            <div style={{ display: "flex", gap: 20 }}>
              {SOURCES.map(({ value, labelKey }) => (
                <label
                  key={value}
                  style={{ display: "flex", alignItems: "center", gap: 8, fontSize: font.body, color: colors.textPrimary }}
                >
                  <input
                    type="radio"
                    name="source"
                    value={value}
                    checked={form.source === value}
                    onChange={() => actions.setField("source", value)}
                    style={{ accentColor: colors.accent }}
                  />
                  {t(labelKey)}
                </label>
              ))}
            </div>
          </fieldset>

          {local ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <Field label={t("recipes.register.localPath")}>
                <input
                  value={form.localPath}
                  placeholder={t("recipes.register.localPathPlaceholder")}
                  onChange={(e) => actions.setField("localPath", e.target.value)}
                  style={inputStyle}
                />
              </Field>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <Button
                  variant="ghost"
                  type="button"
                  disabled={!form.localPath.trim()}
                  loading={isChecking}
                  onClick={actions.checkWeights}
                >
                  {t("recipes.register.checkWeights")}
                </Button>
                {weightCheck && (
                  <p
                    role="status"
                    style={{
                      margin: 0,
                      fontSize: font.body,
                      color: weightCheck.state === "ok" ? colors.success : colors.danger,
                    }}
                  >
                    {weightCheck.state === "incomplete"
                      ? t("recipes.register.check.incomplete", { files: weightCheck.missing.join(", ") })
                      : t(`recipes.register.check.${weightCheck.state}`)}
                  </p>
                )}
                {checkErrorKey && (
                  <p style={{ margin: 0, fontSize: font.body, color: colors.danger }}>
                    {translateErrorKey(t, checkErrorKey)}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", gap: 16 }}>
              <div style={{ flex: 2 }}>
                <Field label={t("recipes.register.repoId")}>
                  <input
                    value={form.repoId}
                    placeholder={t("recipes.register.repoIdPlaceholder")}
                    onChange={(e) => actions.setField("repoId", e.target.value)}
                    style={inputStyle}
                  />
                </Field>
              </div>
              <div style={{ flex: 1 }}>
                <Field label={t("recipes.register.revision")}>
                  <input
                    value={form.revision}
                    placeholder={t("recipes.register.revisionPlaceholder")}
                    onChange={(e) => actions.setField("revision", e.target.value)}
                    style={inputStyle}
                  />
                </Field>
              </div>
            </div>
          )}

          <Field label={t("recipes.register.name")}>
            <input
              value={form.name}
              onChange={(e) => actions.setField("name", e.target.value)}
              style={{ ...inputStyle, fontFamily: sans }}
            />
          </Field>
          <div style={{ display: "flex", gap: 16 }}>
            <div style={{ flex: 1 }}>
              <Field label={t("recipes.register.contextLength")}>
                <input
                  type="number"
                  min={1}
                  value={form.contextLength}
                  onChange={(e) => actions.setField("contextLength", e.target.value)}
                  style={inputStyle}
                />
              </Field>
            </div>
            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
              <Field label={t("recipes.register.vramReference")}>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={form.vramReferenceGb}
                  onChange={(e) => actions.setField("vramReferenceGb", e.target.value)}
                  style={inputStyle}
                />
              </Field>
              <p style={hintText}>{t("recipes.register.vramHint")}</p>
            </div>
          </div>

          {errorKey && (
            <p role="alert" style={{ margin: 0, fontSize: font.body, color: colors.danger }}>
              {translateErrorKey(t, errorKey)}
            </p>
          )}
          {duplicateId && (
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <p role="status" style={{ margin: 0, fontSize: font.body, color: colors.textPrimary }}>
                {t("recipes.register.duplicate")}
              </p>
              <Button variant="ghost" type="button" onClick={() => openExisting(duplicateId)}>
                {t("recipes.register.openExisting")}
              </Button>
            </div>
          )}

          <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
            <Button variant="ghost" type="button" onClick={backToCustom}>
              {t("recipes.register.cancel")}
            </Button>
            <Button
              variant="primary"
              type="submit"
              disabled={!canSubmit}
              loading={isPending}
              loadingText={t("recipes.register.submitting")}
            >
              {t("recipes.register.submit")}
            </Button>
          </div>
        </form>
      </main>
    </AppShell>
  );
}
