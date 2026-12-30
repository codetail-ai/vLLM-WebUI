import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { colors, font, radius, sans } from "../../theme";

const navButton: CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  width: 32,
  height: 32,
  borderRadius: radius.btn,
  background: "transparent",
  cursor: "pointer",
  padding: 0,
};

export function visiblePages(page: number, pageCount: number): (number | "gap")[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1);
  const keep = new Set([1, pageCount, page - 1, page, page + 1]);
  const pages = [...keep].filter((n) => n >= 1 && n <= pageCount).sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  for (const n of pages) {
    const prev = out.length ? (out[out.length - 1] as number) : 0;
    if (n - prev === 2) out.push(prev + 1);
    else if (n - prev > 2) out.push("gap");
    out.push(n);
  }
  return out;
}

export function Pagination({
  page,
  pageCount,
  perPage,
  onChange,
}: {
  page: number;
  pageCount: number;
  perPage: number;
  onChange: (page: number) => void;
}) {
  const { t } = useTranslation();
  const canPrev = page > 1;
  const canNext = page < pageCount;

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        width: "100%",
        paddingTop: 4,
      }}
    >
      <span style={{ fontFamily: sans, fontSize: font.caps, color: colors.textSecondary, whiteSpace: "nowrap" }}>
        {t("recipes.pagination.range", { page, pages: pageCount, perPage })}
      </span>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <button
          type="button"
          aria-label={t("recipes.pagination.prev")}
          disabled={!canPrev}
          onClick={() => onChange(page - 1)}
          style={{
            ...navButton,
            border: `1px solid ${canPrev ? colors.borderStrong : colors.border}`,
            color: colors.textSecondary,
            opacity: canPrev ? 1 : 0.45,
            cursor: canPrev ? "pointer" : "default",
          }}
        >
          <CaretLeft size={16} weight="bold" />
        </button>
        {visiblePages(page, pageCount).map((n, i) => {
          if (n === "gap") {
            return (
              <span key={`gap-${i}`} aria-hidden style={{ color: colors.textSecondary, fontFamily: sans }}>
                …
              </span>
            );
          }
          const active = n === page;
          return (
            <button
              key={n}
              type="button"
              aria-label={t("recipes.pagination.goToPage", { page: n })}
              aria-current={active ? "page" : undefined}
              onClick={() => onChange(n)}
              style={{
                ...navButton,
                border: active ? "none" : `1px solid ${colors.borderStrong}`,
                background: active ? colors.accent : "transparent",
                color: active ? colors.textOnDark : colors.textPrimary,
                fontFamily: sans,
                fontSize: font.body,
                fontWeight: active ? 600 : 500,
              }}
            >
              {n}
            </button>
          );
        })}
        <button
          type="button"
          aria-label={t("recipes.pagination.next")}
          disabled={!canNext}
          onClick={() => onChange(page + 1)}
          style={{
            ...navButton,
            border: `1px solid ${canNext ? colors.borderStrong : colors.border}`,
            color: colors.textPrimary,
            opacity: canNext ? 1 : 0.45,
            cursor: canNext ? "pointer" : "default",
          }}
        >
          <CaretRight size={16} weight="bold" />
        </button>
      </div>
    </div>
  );
}
