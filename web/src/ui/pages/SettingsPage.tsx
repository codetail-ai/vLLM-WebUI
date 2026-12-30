import { type CSSProperties, type FormEvent, useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useChangePassword } from "../../core/hooks/useChangePassword";
import { useLanguage } from "../../core/hooks/useLanguage";
import { useLogoutAll } from "../../core/hooks/useLogoutAll";
import { type ParameterRow, useSystemParameters } from "../../core/hooks/useSystemParameters";
import type { SupportedLanguage } from "../../core/i18n";
import { translateErrorKey } from "../../core/i18n/errors";
import { Button } from "../components/Button";
import { ErrorAlert } from "../components/ErrorAlert";
import { Modal } from "../components/Modal";
import { PasswordInput } from "../components/PasswordInput";
import { AppShell } from "../components/Sidebar";
import { Toast } from "../components/Toast";
import { useUnsavedChangesGuard } from "../lib/useUnsavedChangesGuard";
import { colors, font, mono, radius, sans } from "../theme";

const fieldLabel: CSSProperties = {
  fontFamily: sans,
  fontSize: font.body,
  fontWeight: 600,
  color: colors.textPrimary,
};

const fieldStyle: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 7,
};

const cardStyle: CSSProperties = {
  background: colors.card,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.card,
  padding: 24,
  display: "flex",
  flexDirection: "column",
  gap: 18,
};

const inputStyle: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "10px 14px",
  background: colors.bgSidebar,
  color: colors.textPrimary,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.btn,
  fontFamily: mono,
  fontSize: font.body,
  outline: "none",
};

const noticeStyle = (color: string): CSSProperties => ({
  color,
  fontSize: font.body,
  margin: 0,
});

const cardTitleStyle: CSSProperties = {
  fontWeight: 600,
  fontSize: font.lg,
  letterSpacing: "-0.2px",
  color: colors.textPrimary,
  margin: 0,
};

const hintStyle: CSSProperties = { ...noticeStyle(colors.textSecondary), fontSize: font.caps };

function ParameterField({
  row,
  onChange,
}: {
  row: ParameterRow;
  onChange: (key: string, value: string) => void;
}) {
  const { t } = useTranslation();
  const id = `param-${row.key}`;
  const secret = row.type === "secret";
  const defaultText = secret
    ? t("settings.parameters.secretHint")
    : String(row.default) === ""
      ? t("settings.parameters.defaultEmpty")
      : t("settings.parameters.default", { value: row.default });
  const inputType = row.type === "int" ? "number" : secret && row.dirty ? "password" : "text";
  return (
    <div style={fieldStyle}>
      <label style={fieldLabel} htmlFor={id}>
        {t(`settings.parameters.labels.${row.key}`)}
      </label>
      <input
        id={id}
        type={inputType}
        autoComplete={secret ? "off" : undefined}
        min={row.min ?? undefined}
        max={row.max ?? undefined}
        value={row.draft}
        disabled={row.read_only}
        aria-invalid={row.error !== null}
        aria-describedby={`${id}-hint`}
        onChange={(e) => onChange(row.key, e.target.value)}
        style={{
          ...inputStyle,
          borderColor: row.error ? colors.danger : row.dirty ? colors.accent : colors.border,
          opacity: row.read_only ? 0.7 : 1,
        }}
      />
      <p id={`${id}-hint`} style={row.error ? noticeStyle(colors.danger) : hintStyle}>
        {row.error
          ? translateErrorKey(t, row.error.key, row.error.params)
          : row.read_only
            ? t("settings.parameters.readOnly")
            : defaultText}
      </p>
    </div>
  );
}

function SystemParametersCard() {
  const { t } = useTranslation();
  const { parameters, dirtyCount, isPending, isError, errorKey, actions } = useSystemParameters();
  useUnsavedChangesGuard(dirtyCount > 0, t("settings.parameters.leaveConfirm"));
  const errorText = translateErrorKey(t, errorKey);
  const [toast, setToast] = useState<string | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);
  const save = async () => {
    if (await actions.save()) setToast(t("settings.parameters.saved"));
  };

  return (
    <section style={cardStyle}>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <h2 style={cardTitleStyle}>{t("settings.parameters.title")}</h2>
        <p style={hintStyle}>{t("settings.parameters.description")}</p>
      </div>
      {isError && <ErrorAlert message={t("settings.parameters.loadError")} />}
      {!isPending && !isError && (
        <>
          {parameters.map((row) => (
            <ParameterField key={row.key} row={row} onChange={actions.setDraft} />
          ))}
          {errorText && <p style={noticeStyle(colors.danger)}>{errorText}</p>}
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <Button variant="primary" disabled={dirtyCount === 0} onClick={save}>
              {t("settings.parameters.save")}
            </Button>
            <Button variant="ghost" disabled={dirtyCount === 0} onClick={actions.cancel}>
              {t("settings.parameters.cancel")}
            </Button>
            {dirtyCount > 0 && (
              <span style={hintStyle}>
                {t("settings.parameters.unsaved", { count: dirtyCount })}
              </span>
            )}
          </div>
        </>
      )}
      <Toast message={toast} onDismiss={dismissToast} />
    </section>
  );
}

function LogoutAllSection() {
  const { t } = useTranslation();
  const { errorKey, actions } = useLogoutAll();
  const [confirming, setConfirming] = useState(false);
  const errorText = translateErrorKey(t, errorKey);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 10,
        paddingTop: 18,
        borderTop: `1px solid ${colors.border}`,
      }}
    >
      <p style={hintStyle}>{t("settings.logoutAll.description")}</p>
      {errorText && <p style={noticeStyle(colors.danger)}>{errorText}</p>}
      <Button
        variant="danger"
        onClick={() => setConfirming(true)}
        style={{ alignSelf: "flex-start" }}
      >
        {t("settings.logoutAll.button")}
      </Button>
      <Modal
        open={confirming}
        onClose={() => setConfirming(false)}
        title={t("settings.logoutAll.confirmTitle")}
        width={440}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: 24 }}>
          <span style={{ fontSize: font.title, fontWeight: 600, color: colors.textPrimary }}>
            {t("settings.logoutAll.confirmTitle")}
          </span>
          <span style={{ fontSize: font.body, lineHeight: 1.5, color: colors.textSecondary }}>
            {t("settings.logoutAll.confirmBody")}
          </span>
          <div style={{ display: "flex", gap: 12, justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              {t("settings.logoutAll.cancel")}
            </Button>
            <Button
              variant="dangerSolid"
              onClick={async () => {
                await actions.logoutAll();
                setConfirming(false);
              }}
            >
              {t("settings.logoutAll.confirm")}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default function SettingsPage() {
  const { t } = useTranslation();
  const {
    currentPassword, newPassword, confirm,
    errorKey, isPending, isSuccess, actions,
  } = useChangePassword();
  const { language, available, actions: languageActions } = useLanguage();

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    actions.submit();
  };
  const errorText = translateErrorKey(t, errorKey);

  return (
    <AppShell>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          padding: "14px 32px",
          borderBottom: `1px solid ${colors.border}`,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <h1 style={{ fontWeight: 600, fontSize: font.title, margin: 0, color: colors.textPrimary }}>
            {t("settings.title")}
          </h1>
          <span style={{ fontSize: font.caps, color: colors.textSecondary }}>
            {t("settings.subtitle")}
          </span>
        </div>
      </header>
      <main
        style={{ display: "flex", flexDirection: "column", gap: 24, padding: "24px 32px 32px" }}
      >
        <div
          style={{
            width: 520,
            maxWidth: "100%",
            boxSizing: "border-box",
            display: "flex",
            flexDirection: "column",
            gap: 24,
          }}
        >
          <section style={cardStyle}>
            <h2
              style={{
                fontWeight: 600,
                fontSize: font.lg,
                letterSpacing: "-0.2px",
                color: colors.textPrimary,
                margin: 0,
              }}
            >
              {t("settings.changePassword")}
            </h2>
            <form onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div style={fieldStyle}>
                <label style={fieldLabel} htmlFor="current-password">
                  {t("settings.currentPasswordLabel")}
                </label>
                <PasswordInput
                  id="current-password"
                  autoComplete="current-password"
                  inputStyle={inputStyle}
                  value={currentPassword}
                  onChange={actions.setCurrentPassword}
                />
              </div>
              <div style={fieldStyle}>
                <label style={fieldLabel} htmlFor="new-password">
                  {t("settings.newPasswordLabel")}
                </label>
                <PasswordInput
                  id="new-password"
                  autoComplete="new-password"
                  inputStyle={inputStyle}
                  value={newPassword}
                  onChange={actions.setNewPassword}
                />
              </div>
              <div style={fieldStyle}>
                <label style={fieldLabel} htmlFor="confirm-password">
                  {t("settings.confirmLabel")}
                </label>
                <PasswordInput
                  id="confirm-password"
                  autoComplete="new-password"
                  inputStyle={inputStyle}
                  value={confirm}
                  onChange={actions.setConfirm}
                />
              </div>
              {errorText && <p style={noticeStyle(colors.danger)}>{errorText}</p>}
              {isSuccess && (
                <p style={noticeStyle(colors.success)}>{t("settings.success")}</p>
              )}
              <Button
                type="submit"
                variant="primary"
                loading={isPending}
                loadingText={t("settings.submitting")}
                style={{ alignSelf: "flex-start" }}
              >
                {t("settings.submit")}
              </Button>
            </form>
            <LogoutAllSection />
          </section>

          <section style={cardStyle}>
            <h2
              style={{
                fontWeight: 600,
                fontSize: font.lg,
                letterSpacing: "-0.2px",
                color: colors.textPrimary,
                margin: 0,
              }}
            >
              {t("settings.language.title")}
            </h2>
            <div style={fieldStyle}>
              <select
                id="language"
                aria-label={t("settings.language.title")}
                value={language}
                onChange={(e) => languageActions.select(e.target.value as SupportedLanguage)}
                style={{ ...inputStyle, fontFamily: sans, cursor: "pointer" }}
              >
                {available.map((code) => (
                  <option key={code} value={code}>
                    {t(`settings.language.${code}`)}
                  </option>
                ))}
              </select>
              <p style={{ ...noticeStyle(colors.textSecondary), fontSize: font.body }}>
                {t("settings.language.description")}
              </p>
            </div>
          </section>

          <SystemParametersCard />
        </div>
      </main>
    </AppShell>
  );
}
