import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { LOCALES, type Locale } from "./i18n";
import type { Messages } from "./locales/ja";

const STORAGE_KEY = "okzldap-locale";

interface I18nValue {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: Messages;
}

const Ctx = createContext<I18nValue | null>(null);

function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "ja" || saved === "en") return saved;
  } catch {
    // 保存領域が使えない環境では自動判定に任せる
  }
  return navigator.language.toLowerCase().startsWith("ja") ? "ja" : "en";
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);

  const value = useMemo<I18nValue>(() => ({
    locale,
    setLocale: (l: Locale) => {
      setLocaleState(l);
      try {
        localStorage.setItem(STORAGE_KEY, l);
      } catch {
        // 保存に失敗しても表示は切り替える
      }
    },
    t: LOCALES[locale].messages,
  }), [locale]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useI18n(): I18nValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useI18n は I18nProvider の内側で使ってください");
  return v;
}
