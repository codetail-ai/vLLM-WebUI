import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  SUPPORTED_LANGUAGES,
  changeLanguage,
  type SupportedLanguage,
} from "../i18n";

export interface LanguageState {
  language: SupportedLanguage;
  available: readonly SupportedLanguage[];
  actions: {
    select: (language: SupportedLanguage) => void;
  };
}

export function useLanguage(): LanguageState {
  const { i18n } = useTranslation();

  const select = useCallback((language: SupportedLanguage) => {
    changeLanguage(language);
  }, []);
  const actions = useMemo(() => ({ select }), [select]);

  const resolved = i18n.resolvedLanguage ?? i18n.language;

  return {
    language: SUPPORTED_LANGUAGES.includes(resolved as SupportedLanguage)
      ? (resolved as SupportedLanguage)
      : "en",
    available: SUPPORTED_LANGUAGES,
    actions,
  };
}
