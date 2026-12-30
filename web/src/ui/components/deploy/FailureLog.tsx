import { useTranslation } from "react-i18next";
import { colors, font, mono, radius, sans } from "../../theme";

export function FailureLog({ log, failedAt }: { log: string | null | undefined; failedAt?: string | null }) {
  const { t } = useTranslation();
  return (
    <details>
      <summary
        style={{
          cursor: "pointer",
          fontFamily: sans,
          fontSize: font.caps,
          fontWeight: 600,
          color: colors.textSecondary,
        }}
      >
        {t("deploy.banner.failureLog")}
        {failedAt && (
          <span style={{ fontFamily: mono, fontWeight: 400 }}>
            {" · "}
            {t("deploy.banner.failureLogAt", { time: new Date(failedAt).toLocaleString() })}
          </span>
        )}
      </summary>
      {log ? (
        <pre
          tabIndex={0}
          style={{
            margin: "8px 0 0",
            maxHeight: 320,
            overflow: "auto",
            padding: 16,
            background: colors.bgDeep,
            color: colors.textOnDeep,
            borderRadius: radius.btn,
            fontFamily: mono,
            fontSize: font.caps,
            whiteSpace: "pre-wrap",
            wordBreak: "break-all",
          }}
        >
          {log}
        </pre>
      ) : (
        <p style={{ margin: "8px 0 0", fontSize: font.caps, color: colors.textSecondary }}>
          {t("deploy.banner.failureLogEmpty")}
        </p>
      )}
    </details>
  );
}
