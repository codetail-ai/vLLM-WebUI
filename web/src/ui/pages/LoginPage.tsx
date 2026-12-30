import { Lock, User } from "@phosphor-icons/react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { Navigate } from "react-router-dom";
import { useLogin } from "../../core/hooks/useLogin";
import { translateErrorKey } from "../../core/i18n/errors";
import {
  AuthCard,
  errorStyle,
  fieldGroupStyle,
  fieldStyle,
  formStyle,
  inputStyle,
  labelStyle,
} from "../components/AuthCard";
import { Button } from "../components/Button";
import { PasswordInput } from "../components/PasswordInput";
import { fieldIcon, fieldIconInset, focusRing } from "../theme";

export default function LoginPage() {
  const { t } = useTranslation();
  const { redirectTo, username, password, errorKey, isPending, actions } = useLogin();
  const [usernameFocused, setUsernameFocused] = useState(false);

  if (redirectTo) return <Navigate to={redirectTo} replace />;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    actions.submit();
  };
  const errorText = translateErrorKey(t, errorKey);

  return (
    <AuthCard title={t("login.title")}>
      <form onSubmit={onSubmit} style={formStyle} noValidate>
        <div style={fieldGroupStyle}>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="username">
              {t("login.usernameLabel")}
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
                required
              />
            </div>
          </div>
          <div style={fieldStyle}>
            <label style={labelStyle} htmlFor="password">
              {t("login.passwordLabel")}
            </label>
            <PasswordInput
              id="password"
              autoComplete="current-password"
              inputStyle={inputStyle}
              leadingIcon={<Lock size={15} />}
              value={password}
              onChange={actions.setPassword}
              required
            />
          </div>
        </div>
        {errorText && <p style={errorStyle}>{errorText}</p>}
        <Button
          type="submit"
          variant="primary"
          loading={isPending}
          loadingText={t("login.signingIn")}
          style={{ width: "100%" }}
        >
          {t("login.signIn")}
        </Button>
      </form>
    </AuthCard>
  );
}
