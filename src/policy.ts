import type { Messages } from "./locales/ja";

/** 接続先の環境種別（okzMongo と同じ 3 段階） */
export type EnvironmentTier = "production" | "staging" | "development";

/** 操作ごとの扱い: 許可 / 警告（確認を出す） / 禁止 */
export type PermissionLevel = "allow" | "warn" | "block";

/** ポリシーの対象になる LDAP 操作 */
export type OperationKey =
  | "addEntry"
  | "modifyEntry"
  | "deleteEntry"
  | "changePassword"
  | "changePhoto"
  | "importLdif";

export type PolicyMatrix = Record<EnvironmentTier, Record<OperationKey, PermissionLevel>>;

export const ENVIRONMENT_TIERS: EnvironmentTier[] = ["production", "staging", "development"];

export const OPERATION_KEYS: OperationKey[] = [
  "addEntry",
  "modifyEntry",
  "deleteEntry",
  "changePassword",
  "changePhoto",
  "importLdif",
];

/** 既定の方針（本番は確認、一括取り込みは禁止。開発は制限なし） */
export const DEFAULT_POLICY: PolicyMatrix = {
  production: {
    addEntry: "warn",
    modifyEntry: "warn",
    deleteEntry: "warn",
    changePassword: "warn",
    changePhoto: "warn",
    importLdif: "block",
  },
  staging: {
    addEntry: "allow",
    modifyEntry: "allow",
    deleteEntry: "warn",
    changePassword: "allow",
    changePhoto: "allow",
    importLdif: "warn",
  },
  development: {
    addEntry: "allow",
    modifyEntry: "allow",
    deleteEntry: "allow",
    changePassword: "allow",
    changePhoto: "allow",
    importLdif: "allow",
  },
};

/** 保存先（ブラウザごとの設定。okzMongo と同じく端末ごとに保持する） */
const STORAGE_KEY = "okzldap-policy";

export function loadPolicy(): PolicyMatrix {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_POLICY;
    const parsed = JSON.parse(raw) as Partial<PolicyMatrix>;
    const merged = {} as PolicyMatrix;
    for (const env of ENVIRONMENT_TIERS) {
      // 保存後に操作が増えても既定値で補う
      merged[env] = { ...DEFAULT_POLICY[env], ...(parsed[env] ?? {}) };
    }
    return merged;
  } catch {
    return DEFAULT_POLICY;
  }
}

export function savePolicy(policy: PolicyMatrix): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(policy));
  } catch {
    // 保存できなくても、この回の画面では設定が有効
  }
}

export const PERMISSION_LEVELS: PermissionLevel[] = ["allow", "warn", "block"];

export const ENV_LABEL_KEY: Record<EnvironmentTier, keyof Messages> = {
  production: "envProduction",
  staging: "envStaging",
  development: "envDevelopment",
};

export const OP_LABEL_KEY: Record<OperationKey, keyof Messages> = {
  addEntry: "policyOpAddEntry",
  modifyEntry: "policyOpModifyEntry",
  deleteEntry: "policyOpDeleteEntry",
  changePassword: "policyOpChangePassword",
  changePhoto: "policyOpChangePhoto",
  importLdif: "policyOpImportLdif",
};

export const PERMISSION_LABEL_KEY: Record<PermissionLevel, keyof Messages> = {
  allow: "policyLevelAllow",
  warn: "policyLevelWarn",
  block: "policyLevelBlock",
};

export const ENV_COLOR: Record<EnvironmentTier, string> = {
  production: "var(--red)",
  staging: "var(--yellow)",
  development: "var(--green)",
};

/** 環境種別の文字列を正規化する（不明な値は開発扱い） */
export function toEnvironment(value: string | null | undefined): EnvironmentTier {
  return ENVIRONMENT_TIERS.includes(value as EnvironmentTier) ? (value as EnvironmentTier) : "development";
}

export function getPermission(policy: PolicyMatrix, env: EnvironmentTier, op: OperationKey): PermissionLevel {
  return policy[env]?.[op] ?? "allow";
}
