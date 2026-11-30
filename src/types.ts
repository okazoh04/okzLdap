// Rust 側（state.rs / ldap_ops.rs）の serde 形式に対応する型
import type { EnvironmentTier } from "./policy";

export type Security = "none" | "starttls" | "ldaps";

/** 接続設定（パスワード本体は含まない） */
export interface ConnectionInfo {
  id: string;
  name: string;
  host: string;
  port: number;
  security: Security;
  allowInvalidCerts: boolean;
  bindDn: string;
  hasPassword: boolean;
  baseDn: string;
  environment: EnvironmentTier;
  ssh: SshInfo | null;
}

/** SSH 設定（パスワード本体は含まない） */
export interface SshInfo {
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  keyFile: string;
  hasPassword: boolean;
}

/** SSH 設定の入力。password: undefined=変更しない / ""=削除 / 文字列=設定 */
export interface SshInput {
  enabled: boolean;
  host: string;
  port: number;
  username: string;
  keyFile: string;
  password?: string;
}

/** 接続フォームから送る値 */
export interface ConnectionInput {
  id: string | null;
  name: string;
  host: string;
  port: number;
  security: Security;
  allowInvalidCerts: boolean;
  bindDn: string;
  /** undefined=変更しない / ""=削除 / 文字列=設定 */
  password?: string;
  baseDn: string;
  environment: EnvironmentTier;
  ssh: SshInput | null;
}

export interface Attr {
  name: string;
  values: string[];
  binary: boolean;
}

/** 追加できる属性の候補（サーバーのスキーマ由来） */
export interface AttrCandidate {
  name: string;
  /** MUST（必須） */
  required: boolean;
  /** SINGLE-VALUE（値は 1 つだけ） */
  single: boolean;
}

export interface EntrySummary {
  dn: string;
  hasChildren: boolean | null;
}

/** 検索結果。truncated は件数の上限に達して途中までであることを示す */
export interface SearchResult {
  entries: EntrySummary[];
  truncated: boolean;
}

export interface EntryData {
  dn: string;
  attributes: Attr[];
}

export interface OpLog {
  ts: number;
  connectionId: string;
  op: string;
  dn: string;
  detail: string;
  durationMs: number;
  ok: boolean;
}

export type Scope = "base" | "one" | "sub";

/** LDIF 書き出しの結果（キャンセル時は null） */
export interface ExportResult {
  path: string;
  count: number;
}

export interface ImportFailure {
  /** 解析前の失敗では空文字 */
  dn: string;
  error: string;
}

/** LDIF 読み込みの結果（キャンセル時は null） */
export interface ImportReport {
  total: number;
  added: number;
  failed: ImportFailure[];
}

/** 中央エリアのタブ */
export type Tab =
  | { kind: "entry"; key: string; connectionId: string; dn: string }
  | { kind: "search"; key: string; connectionId: string; base: string; scope: Scope; filter: string };

/** RDN（先頭の名前部分）を表示名にする。例: "ou=People,dc=example" -> "ou=People" */
export function rdnOf(dn: string): string {
  const i = indexOfUnescapedComma(dn);
  return i < 0 ? dn : dn.slice(0, i);
}

/** 親 DN を返す。ルートなら空文字 */
export function parentOf(dn: string): string {
  const i = indexOfUnescapedComma(dn);
  return i < 0 ? "" : dn.slice(i + 1);
}

function indexOfUnescapedComma(dn: string): number {
  for (let i = 0; i < dn.length; i++) {
    if (dn[i] === "\\") { i++; continue; }
    if (dn[i] === ",") return i;
  }
  return -1;
}
