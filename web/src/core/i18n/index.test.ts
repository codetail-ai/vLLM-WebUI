import { describe, expect, it } from "vitest";
import coreEn from "./en.json";
import coreZhTW from "./zh-TW.json";
import { initI18n } from "./index";

const uiEn = { deploy: { title: "UI deploy title" }, uiOnly: { key: "ui-only" } };
const uiZhTW = { deploy: { title: "UI deploy title (zh)" }, uiOnly: { key: "ui only (zh)" } };

describe("initI18n", () => {
  it("initI18n deep-merges core and ui keys in the same subtree", () => {
    const i18n = initI18n({ en: uiEn, "zh-TW": uiZhTW });

    expect(i18n.getResource("en", "translation", "deploy.title")).toBe("UI deploy title");
    expect(i18n.getResource("en", "translation", "deploy.errors")).toEqual(coreEn.deploy.errors);
    expect(i18n.getResource("zh-TW", "translation", "deploy.title")).toBe("UI deploy title (zh)");
    expect(i18n.getResource("zh-TW", "translation", "deploy.errors")).toEqual(
      coreZhTW.deploy.errors,
    );
  });

  it("initI18n does not mutate the imported core en.json", () => {
    initI18n({ en: uiEn, "zh-TW": uiZhTW });

    expect(coreEn.deploy).not.toHaveProperty("title");
    expect(coreEn).not.toHaveProperty("uiOnly");
    expect(coreZhTW.deploy).not.toHaveProperty("title");
    expect(coreZhTW).not.toHaveProperty("uiOnly");
  });
});
