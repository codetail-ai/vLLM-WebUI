import { Check, Info, Lock, User } from "@phosphor-icons/react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCreateAccount } from "../../core/hooks/useCreateAccount";
import { translateErrorKey } from "../../core/i18n/errors";
import { colors, fieldIcon, fieldIconInset, focusRing, font, sans } from "../theme";
import {
  AuthCard,
  errorStyle,
  fieldGroupStyle,
  fieldStyle,
  formStyle,
  inputStyle,
  labelStyle,
} from "./AuthCard";
import { Button } from "./Button";
import { PasswordInput } from "./PasswordInput";

export function SetupForm() {
  const { t } = useTranslation();
  const { username, password, confirm, confirmMatches, errorKey, isPending, actions } =
    useCreateAccount();
  const [usernameFocused, setUsernameFocused] = useState(false);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    actions.submit();
  };

  return (
    <AuthCard title={t("setup.title")} subtitle={t("setup.subtitle")}>
      <form onSubmit={onSubmit} style={formStyle} noValidate>
        <div style={fieldGroupStyle}>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="username">
              {t("setup.usernameLabel")}
            </label>
            <div style={{ position: "relative" }}>
              <span style={fieldIcon}>
                <User size={15} />
              </span>
              <input
                id="username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
                style={{
                  ...inputStyle,
                  ...fieldIconInset,
                  ...(usernameFocused ? focusRing : null),
                }}
                value={username}
                onChange={(e) => actions.setUsername(e.target.value)}
                onFocus={() => setUsernameFocused(true)}
                onBlur={() => setUsernameFocused(false)}
              />
            </div>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="password">
              {t("setup.passwordLabel")}
            </label>
            <PasswordInput
              id="password"
              autoComplete="new-password"
              inputStyle={inputStyle}
              leadingIcon={<Lock size={15} />}
              value={password}
              onChange={actions.setPassword}
            />
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="confirm">
              {t("setup.confirmLabel")}
            </label>
            <PasswordInput
              id="confirm"
              autoComplete="new-password"
              inputStyle={inputStyle}
              leadingIcon={<Lock size={15} />}
              trailingIcon={confirmMatches ? <Check size={15} /> : undefined}
              value={confirm}
              onChange={actions.setConfirm}
            />
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ display: "flex", flexShrink: 0, color: colors.textSecondary }}>
            <Info size={14} />
          </span>
          <span
            style={{
              fontFamily: sans,
              fontSize: font.caps,
              lineHeight: 1.4,
              color: colors.textSecondary,
            }}
          >
            {t("setup.hint")}
          </span>
        </div>
        {errorKey && <p style={errorStyle}>{translateErrorKey(t, errorKey)}</p>}
        <Button
          type="submit"
          variant="primary"
          loading={isPending}
          loadingText={t("setup.submitting")}
          style={{ width: "100%" }}
        >
          {t("setup.submit")}
        </Button>
      </form>
    </AuthCard>
  );
}
