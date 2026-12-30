import { useTranslation } from "react-i18next";
import { colors, font, radius, sans } from "../theme";
import { Button } from "./Button";

export function Unreachable({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
        background: colors.bgMain,
      }}
    >
      <section
        role="alert"
        style={{
          background: colors.card,
          border: `1px solid ${colors.border}`,
          borderRadius: radius.card,
          padding: 24,
          display: "flex",
          flexDirection: "column",
          alignItems: "flex-start",
          gap: 12,
          maxWidth: 420,
          fontFamily: sans,
        }}
      >
        <h1 style={{ margin: 0, fontWeight: 600, fontSize: font.title, color: colors.textPrimary }}>
          {t("common.unreachable.title")}
        </h1>
        <p style={{ margin: 0, fontSize: font.body, lineHeight: 1.5, color: colors.textSecondary }}>
          {t("common.unreachable.body")}
        </p>
        <Button variant="primary" onClick={onRetry}>
          {t("common.unreachable.retry")}
        </Button>
      </section>
    </div>
  );
}
