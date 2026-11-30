import { tpl } from "./i18n";
import type { Messages } from "./locales/ja";

/**
 * バックエンドのエラーを表示用の文字列にする。
 * Rust 側は翻訳キーと引数を `ERR:<キー>\t<引数>...` で返すので、現在の言語の文言に差し込む。
 * 対応しない形式（ライブラリの英語エラーなど）はそのまま返す。
 */
export function localizeError(t: Messages, e: unknown): string {
  const raw = typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
  if (!raw.startsWith("ERR:")) return raw;
  const [key, ...args] = raw.slice(4).split("\t");
  const template = (t as unknown as Record<string, unknown>)[key];
  if (typeof template !== "string") return raw;
  const vars: Record<string, string> = {};
  args.forEach((a, i) => { vars[String(i)] = a; });
  return tpl(template, vars);
}
