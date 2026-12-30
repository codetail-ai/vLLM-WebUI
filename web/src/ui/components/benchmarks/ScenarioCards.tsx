import { useTranslation } from "react-i18next";
import {
  BENCHMARK_SCENARIOS,
  type BenchmarkScenario,
} from "../../../core/api/benchmarks";
import { colors, focusRing, font, mono, radius, sans } from "../../theme";

const ORDER: BenchmarkScenario[] = ["chat", "rag", "longform"];

export function ScenarioCards({
  value,
  onChange,
  disabled,
}: {
  value: BenchmarkScenario;
  onChange: (scenario: BenchmarkScenario) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="radiogroup"
      aria-label={t("benchmarks.new.scenarioLabel")}
      style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 12 }}
    >
      {ORDER.map((key) => {
        const active = key === value;
        const { prompt, output } = BENCHMARK_SCENARIOS[key];
        return (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => onChange(key)}
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-start",
              gap: 6,
              padding: 16,
              textAlign: "left",
              background: active ? colors.cardAlt : colors.card,
              border: `1px solid ${active ? focusRing.borderColor : colors.border}`,
              boxShadow: active ? focusRing.boxShadow : "none",
              borderRadius: radius.card,
              cursor: disabled ? "default" : "pointer",
              opacity: disabled ? 0.5 : 1,
              fontFamily: sans,
            }}
          >
            <span style={{ fontSize: font.body, fontWeight: 600, color: colors.textPrimary }}>
              {t(`benchmarks.scenario.${key}.title`)}
            </span>
            <span style={{ fontSize: font.caps, color: colors.textSecondary }}>
              {t(`benchmarks.scenario.${key}.desc`)}
            </span>
            <span style={{ fontFamily: mono, fontSize: font.caps, color: colors.textSecondary }}>
              {t("benchmarks.scenario.lengths", { prompt, output })}
            </span>
          </button>
        );
      })}
    </div>
  );
}
