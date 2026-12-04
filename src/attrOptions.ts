/** 属性記述のオプション（cn;lang-ja;phonetic の「;」以降）の補完 */

/** よく使うオプション。lang-* は RFC 3866 の言語タグ */
const COMMON_OPTIONS = [
  "lang-ja",
  "lang-en",
  "lang-en-us",
  "lang-zh",
  "lang-zh-cn",
  "lang-zh-tw",
  "lang-ko",
  "lang-fr",
  "lang-de",
  "phonetic",
  "binary",
];

/**
 * 入力中の属性名に「;」があれば、最後の「;」までをそのまま残してオプションを付けた候補を返す。
 * 候補は「よく使うオプション」と「このエントリで既に使われているオプション」。入力済みのオプションは除く。
 * 「;」が無ければ null（呼び出し側は通常の属性名候補を使う）。
 */
export function optionSuggestions(input: string, namesInEntry: string[]): string[] | null {
  const cut = input.lastIndexOf(";");
  if (cut < 0) return null;
  const head = input.slice(0, cut);
  if (!head.trim()) return [];
  const already = new Set(head.split(";").slice(1).map(o => o.trim().toLowerCase()));
  const options: string[] = [];
  const seen = new Set<string>();
  const push = (o: string) => {
    const k = o.toLowerCase();
    if (!k || seen.has(k) || already.has(k)) return;
    seen.add(k);
    options.push(o);
  };
  for (const n of namesInEntry) n.split(";").slice(1).forEach(o => push(o.trim()));
  COMMON_OPTIONS.forEach(push);
  return options.map(o => `${head};${o}`);
}
