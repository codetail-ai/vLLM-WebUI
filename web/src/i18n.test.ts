import { describe, expect, it } from "vitest";
import coreEn from "./core/i18n/en.json";
import coreZhTW from "./core/i18n/zh-TW.json";
import uiEn from "./ui/locales/en.json";
import uiZhTW from "./ui/locales/zh-TW.json";
import i18n from "./i18n";

function leafKeys(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) =>
    leafKeys(v, prefix ? `${prefix}.${k}` : k),
  );
}

describe("locale file split", () => {
  it("core and ui share no leaf keys", () => {
    const core = new Set(leafKeys(coreEn));
    const overlap = leafKeys(uiEn).filter((k) => core.has(k));
    expect(overlap).toEqual([]);
  });

  it("semantic error keys resolve from core", () => {
    expect(i18n.t("errors.unknown")).toBe("Something went wrong. Please try again.");
    expect(i18n.t("deployments.status.running")).toBe("Running");
  });

  it("layout text resolves from ui", () => {
    expect(i18n.t("deployments.title")).toBe("Deployments");
    expect(i18n.t("nav.dashboard")).toBe("Dashboard");
  });

  it("every leaf key in core and ui resolves through i18n.t() to something other than the key", () => {
    const union = new Set([...leafKeys(coreEn), ...leafKeys(uiEn)]);
    for (const key of union) {
      expect(i18n.t(key)).not.toBe(key);
    }
  });

  it("the combined number of core and ui leaf keys is as expected", () => {
    const union = new Set([...leafKeys(coreEn), ...leafKeys(uiEn)]);
    expect(union.size).toBe(732);
  });
});

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
}

function leafEntries(value: unknown, prefix = ""): [string, string][] {
  if (typeof value !== "object" || value === null) return [[prefix, String(value)]];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) =>
    leafEntries(v, prefix ? `${prefix}.${k}` : k),
  );
}

describe.each([
  ["core", coreEn, coreZhTW],
  ["ui", uiEn, uiZhTW],
])("%s: zh-TW matches en", (_name, en, zhTW) => {
  it("the key sets are identical", () => {
    const enKeys = new Set(leafKeys(en));
    const zhKeys = new Set(leafKeys(zhTW));
    expect({
      missingInZhTW: [...enKeys].filter((k) => !zhKeys.has(k)).sort(),
      extraInZhTW: [...zhKeys].filter((k) => !enKeys.has(k)).sort(),
    }).toEqual({ missingInZhTW: [], extraInZhTW: [] });
  });

  it("the interpolation variables of every key match en", () => {
    const zh = new Map(leafEntries(zhTW));
    const mismatched = leafEntries(en)
      .filter(([key, value]) => {
        const translated = zh.get(key);
        return translated !== undefined && placeholders(value).join() !== placeholders(translated).join();
      })
      .map(([key]) => key);
    expect(mismatched).toEqual([]);
  });
});

describe("language detection and switching", () => {
  it("the same key resolves to Chinese after switching the language", async () => {
    await i18n.changeLanguage("zh-TW");
    expect(i18n.t("nav.dashboard")).toBe("儀表板");
    expect(i18n.t("errors.unknown")).toBe("發生錯誤，請再試一次。");
    expect(i18n.t("deploy.title", { name: "Qwen" })).toBe("部署 Qwen");
    expect(i18n.t("deploy.errors.port_conflict.headline", { port: 8100 })).toBe(
      "埠號 8100 已被占用",
    );
    await i18n.changeLanguage("en");
  });

  it("deep-merges a subtree split across both files so both sides resolve", () => {
    expect(i18n.t("deploy.errors.port_conflict.headline", { port: 8100 })).toBe(
      "Port 8100 is already in use",
    );
    expect(i18n.t("deploy.title", { name: "Qwen" })).toBe("Deploy Qwen");
    expect(i18n.t("deployments.status.failed")).toBe("Failed");
    expect(i18n.t("deployments.card.stop")).toBe("Stop");
  });
});
