import { createContext, type ReactNode, useContext, useEffect, useMemo, useState } from "react";
import {
  languageCookie,
  readLanguage,
  translateUi,
  type UiLanguage,
  type UiTranslate,
} from "./locale.js";
import { type EnglishGameData, gameText, loadEnglishGameData } from "./localized-game.js";

interface LocaleContext {
  language: UiLanguage;
  setLanguage(language: UiLanguage): void;
  t: UiTranslate;
  game: ReturnType<typeof gameText>;
}

const Locale = createContext<LocaleContext>({
  language: "zh-CN",
  setLanguage: () => undefined,
  t: (message, ...values) => translateUi("zh-CN", message, ...values),
  game: gameText("zh-CN", null),
});

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState(() => readLanguage(document.cookie));
  const [englishData, setEnglishData] = useState<EnglishGameData | null>(null);
  useEffect(() => {
    document.documentElement.lang = language;
    // biome-ignore lint/suspicious/noDocumentCookie: This enum-only preference must persist across loopback ports, including browsers without Cookie Store.
    document.cookie = languageCookie(language);
    if (language === "en") {
      let active = true;
      void loadEnglishGameData()
        .then((data) => {
          if (active) setEnglishData(data);
        })
        .catch(() => {});
      return () => {
        active = false;
      };
    }
  }, [language]);

  const context = useMemo<LocaleContext>(
    () => ({
      language,
      setLanguage,
      t: (message, ...values) => translateUi(language, message, ...values),
      game: gameText(language, englishData),
    }),
    [language, englishData],
  );
  return <Locale.Provider value={context}>{children}</Locale.Provider>;
}

export function useLanguage(): LocaleContext {
  return useContext(Locale);
}
