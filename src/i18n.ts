import ja, { type Messages } from "./locales/ja";
import en from "./locales/en";
import zhCN from "./locales/zh-CN";
import zhTW from "./locales/zh-TW";
import ko from "./locales/ko";
import ru from "./locales/ru";
import kk from "./locales/kk";
import es from "./locales/es";
import pt from "./locales/pt";
import fr from "./locales/fr";
import de from "./locales/de";
import it from "./locales/it";
import nl from "./locales/nl";
import sv from "./locales/sv";
import no from "./locales/no";
import ar from "./locales/ar";
import th from "./locales/th";
import vi from "./locales/vi";

export type Locale =
  | "ja" | "en" | "zh-CN" | "zh-TW" | "ko" | "ru" | "kk" | "es" | "pt"
  | "fr" | "de" | "it" | "nl" | "sv" | "no" | "ar" | "th" | "vi";

/** 言語の一覧（表示名は各言語の自称。okzMongo と同じ並び） */
export const LOCALES: Record<Locale, { label: string; messages: Messages }> = {
  ja: { label: "日本語", messages: ja },
  "zh-CN": { label: "中文（简体）", messages: zhCN },
  "zh-TW": { label: "中文（繁體）", messages: zhTW },
  ko: { label: "한국어", messages: ko },
  ru: { label: "Русский", messages: ru },
  kk: { label: "Қазақша", messages: kk },
  es: { label: "Español", messages: es },
  pt: { label: "Português", messages: pt },
  fr: { label: "Français", messages: fr },
  de: { label: "Deutsch", messages: de },
  it: { label: "Italiano", messages: it },
  nl: { label: "Nederlands", messages: nl },
  sv: { label: "Svenska", messages: sv },
  no: { label: "Norsk", messages: no },
  ar: { label: "العربية", messages: ar },
  th: { label: "ไทย", messages: th },
  vi: { label: "Tiếng Việt", messages: vi },
  en: { label: "English", messages: en },
};

/** `{name}` を vars で置換する */
export function tpl(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}
