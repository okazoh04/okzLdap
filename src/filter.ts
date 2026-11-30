/** 検索条件の 1 行。属性・演算子・値 */
export type FilterOp = "eq" | "contains" | "startsWith" | "present" | "ge" | "le" | "approx";

export interface FilterRow {
  attr: string;
  op: FilterOp;
  value: string;
}

/** フィルタの値を RFC 4515 に従ってエスケープする（\ * ( ) と NUL） */
export function escapeFilterValue(value: string): string {
  return value.replace(/[\\*()\u0000]/g, c => `\\${c.charCodeAt(0).toString(16).padStart(2, "0")}`);
}

/** 1 行を条件式にする。値が空の行（存在確認を除く）は無視する */
function clause(row: FilterRow): string | null {
  const attr = row.attr.trim();
  if (!attr) return null;
  if (row.op === "present") return `(${attr}=*)`;
  if (!row.value) return null;
  const v = escapeFilterValue(row.value);
  switch (row.op) {
    case "eq": return `(${attr}=${v})`;
    case "contains": return `(${attr}=*${v}*)`;
    case "startsWith": return `(${attr}=${v}*)`;
    case "ge": return `(${attr}>=${v})`;
    case "le": return `(${attr}<=${v})`;
    case "approx": return `(${attr}~=${v})`;
  }
}

/** 複数の行を AND / OR で結ぶ。有効な行が無ければ空文字 */
export function buildFilter(rows: FilterRow[], join: "and" | "or"): string {
  const parts = rows.map(clause).filter((p): p is string => p !== null);
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0];
  return `(${join === "and" ? "&" : "|"}${parts.join("")})`;
}
