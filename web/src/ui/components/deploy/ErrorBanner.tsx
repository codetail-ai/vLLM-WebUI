import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ErrorParams } from "../../../core/api/deployments";
import { colors, font, mono, radius } from "../../theme";
import { Button } from "../Button";
import { resolveErrorMessageKeys } from "../../../core/lib/errorKeys";
import { portError, startupTimeoutError } from "../../../core/lib/deployFields";
import { ErrorAlert } from "../ErrorAlert";
import { ErrorMessage } from "./ErrorMessage";
import { FailureLog } from "./FailureLog";

const MAX_STARTUP_TIMEOUT_MINUTES = 1440;

const inputStyle = {
  width: 90,
  padding: "9px 12px",
  background: colors.card,
  border: `1px solid ${colors.border}`,
  borderRadius: radius.btn,
  color: colors.textPrimary,
  fontFamily: mono,
  fontSize: font.body,
};

export function ErrorBanner({
  errorKey,
  params,
  failureLog,
  failedAt,
  onRetry,
  onRetryWithTimeout,
  onViewLog,
  retryDisabled = false,
}: {
  errorKey: string;
  params: ErrorParams | null;
  failureLog?: string | null;
  failedAt?: string | null;
  onRetry: (port?: number) => void | Promise<unknown>;
  onRetryWithTimeout?: (minutes: number) => void | Promise<unknown>;
  onViewLog: () => void;
  retryDisabled?: boolean;
}) {
  const { t } = useTranslation();
  const [portValue, setPortValue] = useState("");
  const short = errorKey.split(".").pop() ?? "container_exited";
  const p = params ?? {};
  const isPortConflict = short === "port_conflict";
  const isHealthTimeout = short === "health_timeout" && onRetryWithTimeout !== undefined;
  const currentMinutes = typeof p.timeout_minutes === "number" ? p.timeout_minutes : 30;
  const [timeoutValue, setTimeoutValue] = useState(
    String(Math.min(MAX_STARTUP_TIMEOUT_MINUTES, currentMinutes * 2)),
  );
  const inputError = isPortConflict
    ? portError(portValue)
    : isHealthTimeout
      ? startupTimeoutError(timeoutValue)
      : null;
  const { headlineKey, bodyKey } = resolveErrorMessageKeys(errorKey, params);

  return (
    <ErrorMessage
      eyebrow={t("deploy.banner.eyebrow")}
      headline={t(headlineKey, p)}
      body={t(bodyKey, p)}
      actions={
        <>
          <Button variant="ghost" onClick={onViewLog}>
            {t("deploy.banner.viewLog")}
          </Button>
          {isPortConflict ? (
            <>
              <input
                aria-label={t("deploy.target.port")}
                value={portValue}
                onChange={(event) => setPortValue(event.target.value)}
                placeholder={t("deploy.banner.portPlaceholder")}
                inputMode="numeric"
                style={inputStyle}
              />
              <Button
                variant="primary"
                disabled={retryDisabled || inputError !== null}
                loadingText={t("common.loading.retrying")}
                onClick={() => onRetry(portValue ? Number(portValue) : undefined)}
              >
                {t("deploy.banner.retryWithPort")}
              </Button>
            </>
          ) : isHealthTimeout ? (
            <>
              <input
                aria-label={t("deploy.banner.timeoutMinutes")}
                value={timeoutValue}
                onChange={(event) => setTimeoutValue(event.target.value)}
                inputMode="numeric"
                style={inputStyle}
              />
              <Button
                variant="primary"
                disabled={retryDisabled || !timeoutValue.trim() || inputError !== null}
                loadingText={t("common.loading.retrying")}
                onClick={() => onRetryWithTimeout(Number(timeoutValue))}
              >
                {t("deploy.banner.retryWithTimeout")}
              </Button>
              <Button
                variant="ghost"
                disabled={retryDisabled}
                loadingText={t("common.loading.retrying")}
                onClick={() => onRetry(undefined)}
              >
                {t("deploy.banner.retry")}
              </Button>
            </>
          ) : (
            <Button
              variant="primary"
              disabled={retryDisabled}
              loadingText={t("common.loading.retrying")}
              onClick={() => onRetry(undefined)}
            >
              {t("deploy.banner.retry")}
            </Button>
          )}
        </>
      }
      details={
        <>
          <ErrorAlert errorKey={inputError?.key} params={inputError?.params} />
          <FailureLog log={failureLog} failedAt={failedAt} />
        </>
      }
    />
  );
}
