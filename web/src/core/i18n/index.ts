import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import coreEn from "./en.json";
import coreZhTW from "./zh-TW.json";

export const SUPPORTED_LANGUAGES = ["en", "zh-TW"] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

const FALLBACK: SupportedLanguage = "en";
const STORAGE_KEY = "vllm-webui.language";

export interface UiResources {
  en: Record<string, unknown>;
  "zh-TW": Record<string, unknown>;
}

function isSupported(value: string | null | undefined): value is SupportedLanguage {
  return SUPPORTED_LANGUAGES.includes(value as SupportedLanguage);
}

export function readStoredLanguage(): SupportedLanguage | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return isSupported(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function matchLanguage(tags: readonly string[]): SupportedLanguage {
  for (const raw of tags) {
    const tag = raw.toLowerCase();
    if (tag.startsWith("zh")) {
      if (/\b(cn|hans|sg|my)\b/.test(tag)) continue;
      return "zh-TW";
    }
    if (tag.startsWith("en")) return "en";
  }
  return FALLBACK;
}

export function detectLanguage(): SupportedLanguage {
  return readStoredLanguage() ?? matchLanguage(navigator.languages ?? [navigator.language]);
}

export function changeLanguage(language: SupportedLanguage): void {
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
  }
  void i18n.changeLanguage(language);
}

export function initI18n(ui: UiResources) {
  i18n.on("languageChanged", (language) => {
    document.documentElement.lang = language;
  });
  i18n.use(initReactI18next).init({
    resources: {
      en: { translation: structuredClone(coreEn) },
      "zh-TW": { translation: structuredClone(coreZhTW) },
    },
    lng: detectLanguage(),
    fallbackLng: FALLBACK,
    interpolation: { escapeValue: false },
  });
  for (const language of SUPPORTED_LANGUAGES) {
    i18n.addResourceBundle(language, "translation", ui[language], true, true);
  }
  return i18n;
}

export default i18n;
