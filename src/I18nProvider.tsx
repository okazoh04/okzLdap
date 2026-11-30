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

/** 保存済みの言語（未保存・不明なら navigator.language から判定。okzMongo と同じ順序） */
function initialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && saved in LOCALES) return saved as Locale;
  } catch {
    // 保存領域が使えない環境では自動判定に任せる
  }
  const lang = navigator.language;
  if (lang.startsWith("zh-TW") || lang.startsWith("zh-HK")) return "zh-TW";
  if (lang.startsWith("zh")) return "zh-CN";
  if (lang.startsWith("ko")) return "ko";
  if (lang.startsWith("ja")) return "ja";
  return "en";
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
