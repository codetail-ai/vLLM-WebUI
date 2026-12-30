import { afterEach, describe, expect, it, vi } from "vitest";
import i18n, { changeLanguage, matchLanguage, readStoredLanguage } from "./index";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("matchLanguage", () => {
  it("every Traditional Chinese tag maps to zh-TW", () => {
    for (const tag of ["zh-TW", "zh-tw", "zh-Hant", "zh-Hant-TW", "zh-HK", "zh"]) {
      expect(matchLanguage([tag])).toBe("zh-TW");
    }
  });

  it("Simplified Chinese does not map to zh-TW and falls back to English", () => {
    for (const tag of ["zh-CN", "zh-Hans", "zh-Hans-CN", "zh-SG"]) {
      expect(matchLanguage([tag])).toBe("en");
    }
  });

  it("matches in order and takes the first supported language", () => {
    expect(matchLanguage(["ja-JP", "zh-TW", "en-US"])).toBe("zh-TW");
    expect(matchLanguage(["ja-JP", "en-US", "zh-TW"])).toBe("en");
  });

  it("falls back to English when no language is supported", () => {
    expect(matchLanguage(["ja-JP", "ko-KR"])).toBe("en");
    expect(matchLanguage([])).toBe("en");
  });
});

describe("readStoredLanguage", () => {
  it("returns null when nothing is stored", () => {
    expect(readStoredLanguage()).toBeNull();
  });

  it("returns the stored language when it is still supported", () => {
    localStorage.setItem("vllm-webui.language", "zh-TW");
    expect(readStoredLanguage()).toBe("zh-TW");
  });

  it("returns null rather than the raw value when the stored language is no longer supported", () => {
    localStorage.setItem("vllm-webui.language", "ja-JP");
    expect(readStoredLanguage()).toBeNull();
  });

  it("returns null instead of throwing to the caller when reading localStorage throws", () => {
    vi.stubGlobal("localStorage", {
      getItem() {
        throw new DOMException("denied", "SecurityError");
      },
    });
    expect(readStoredLanguage()).toBeNull();
  });
});

describe("changeLanguage", () => {
  it("changeLanguage still switches the language when writing localStorage throws", async () => {
    vi.stubGlobal("localStorage", {
      setItem() {
        throw new DOMException("denied", "SecurityError");
      },
    });
    try {
      expect(() => changeLanguage("zh-TW")).not.toThrow();
      await vi.waitFor(() => expect(i18n.language).toBe("zh-TW"));
    } finally {
      vi.unstubAllGlobals();
      await i18n.changeLanguage("en");
    }
  });

  it("keeps the document language in step with the interface language", async () => {
    try {
      changeLanguage("zh-TW");
      await vi.waitFor(() => expect(document.documentElement.lang).toBe("zh-TW"));
    } finally {
      await i18n.changeLanguage("en");
    }
    expect(document.documentElement.lang).toBe("en");
  });
});
