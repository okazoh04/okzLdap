import ja, { type Messages } from "./locales/ja";
import en from "./locales/en";

export type Locale = "ja" | "en";

export const LOCALES: Record<Locale, { label: string; messages: Messages }> = {
  ja: { label: "日本語", messages: ja },
  en: { label: "English", messages: en },
};

/** `{name}` を vars で置換する */
export function tpl(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (_, k: string) => (k in vars ? String(vars[k]) : `{${k}}`));
}
