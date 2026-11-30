import { rdnOf } from "./types";

/** 数字は数値として比べ、大文字小文字は区別しない（"uid=2" < "uid=10"） */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** 名前（RDN）順に比べる。同じ名前のときは DN 全体で決める */
export function compareRdn(a: string, b: string): number {
  return collator.compare(rdnOf(a), rdnOf(b)) || collator.compare(a, b);
}

/** DN 全体の順に比べる */
export function compareDn(a: string, b: string): number {
  return collator.compare(a, b);
}
