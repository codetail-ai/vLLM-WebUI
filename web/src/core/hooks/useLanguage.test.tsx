import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import i18n from "../../i18n";
import { useLanguage } from "./useLanguage";

afterEach(async () => {
  localStorage.clear();
  await i18n.changeLanguage("en");
});

describe("useLanguage", () => {
  it("returns the current language and the available options", () => {
    const { result } = renderHook(() => useLanguage());

    expect(result.current.language).toBe("en");
    expect(result.current.available).toEqual(["en", "zh-TW"]);
  });

  it("selecting a language takes effect immediately and is remembered", () => {
    const { result } = renderHook(() => useLanguage());

    act(() => {
      result.current.actions.select("zh-TW");
    });

    expect(result.current.language).toBe("zh-TW");
    expect(i18n.t("nav.dashboard")).toBe("儀表板");
    expect(localStorage.getItem("vllm-webui.language")).toBe("zh-TW");
  });

  it("returns resolvedLanguage rather than i18n.language when the fallback applies", () => {
    const original = { language: i18n.language, resolvedLanguage: i18n.resolvedLanguage };
    i18n.language = "zh-Hant";
    i18n.resolvedLanguage = "zh-TW";
    try {
      const { result } = renderHook(() => useLanguage());
      expect(result.current.language).toBe("zh-TW");
    } finally {
      i18n.language = original.language;
      i18n.resolvedLanguage = original.resolvedLanguage;
    }
  });
});
