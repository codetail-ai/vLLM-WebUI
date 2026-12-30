import { useTranslation } from "react-i18next";
import { capsLabel, colors, font, mono, radius } from "../../theme";

export function NoGpuGuide({ errorKey }: { errorKey: string | null }) {
  const { t } = useTranslation();
  return (
    <section
      role="alert"
      style={{
        background: colors.warningBg,
        border: `1px solid ${colors.border}`,
        borderRadius: radius.card,
        padding: 24,
        display: "flex",
        flexDirection: "column",
        gap: 12,
        maxWidth: 720,
      }}
    >
      <h2 style={{ margin: 0, fontWeight: 600, fontSize: font.title, color: colors.textPrimary }}>
        {t("hardware.no_gpu.title")}
      </h2>
      {errorKey && (
        <p
          style={{
            margin: 0,
            fontFamily: mono,
            ...capsLabel,
            color: colors.warning,
          }}
        >
          {t(errorKey)}
        </p>
      )}
      <p style={{ margin: 0, fontSize: font.body, color: colors.textPrimary }}>{t("hardware.no_gpu.intro")}</p>
      <ol
        style={{
          margin: 0,
          paddingLeft: 20,
          fontSize: font.body,
          color: colors.textPrimary,
          display: "flex",
          flexDirection: "column",
          gap: 6,
        }}
      >
        <li>{t("hardware.no_gpu.step1")}</li>
        <li>{t("hardware.no_gpu.step2")}</li>
        <li>{t("hardware.no_gpu.step3")}</li>
      </ol>
      <a
        href="https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html"
        target="_blank"
        rel="noreferrer"
        style={{ color: colors.textSecondary, fontSize: font.body }}
      >
        {t("hardware.no_gpu.docs")} ↗
      </a>
    </section>
  );
}
