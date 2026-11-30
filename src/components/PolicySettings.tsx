import { useState, type CSSProperties } from "react";
import Modal from "./Modal";
import { useI18n } from "../I18nProvider";
import { usePolicy } from "../PolicyProvider";
import {
  ENVIRONMENT_TIERS, OPERATION_KEYS, PERMISSION_LEVELS,
  ENV_LABEL_KEY, OP_LABEL_KEY, PERMISSION_LABEL_KEY, ENV_COLOR,
  type PolicyMatrix, type PermissionLevel, type OperationKey, type EnvironmentTier,
} from "../policy";

const LEVEL_COLOR: Record<PermissionLevel, string> = {
  allow: "var(--green)",
  warn: "var(--yellow)",
  block: "var(--red)",
};

const cellStyle: CSSProperties = { padding: "6px 8px", textAlign: "center" };

/** 環境種別 × 操作の許可レベルを編集する。保存するまでは反映しない */
export default function PolicySettings({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const { policy, setPolicy } = usePolicy();
  const [draft, setDraft] = useState<PolicyMatrix>(policy);

  const setCell = (env: EnvironmentTier, op: OperationKey, level: PermissionLevel) => {
    setDraft(prev => ({ ...prev, [env]: { ...prev[env], [op]: level } }));
  };

  const handleSave = () => {
    setPolicy(draft);
    onClose();
  };

  return (
    <Modal
      title={t.policySettingsTitle}
      onClose={onClose}
      width={640}
      footer={
        <>
          <button onClick={onClose}>{t.cancel}</button>
          <button className="primary" onClick={handleSave}>{t.save}</button>
        </>
      }
    >
      <div className="hint" style={{ marginBottom: 12 }}>{t.policySettingsHint}</div>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
        <thead>
          <tr>
            <th style={{ ...cellStyle, textAlign: "left", color: "var(--text-muted)" }} />
            {ENVIRONMENT_TIERS.map(env => (
              <th key={env} style={{ ...cellStyle, color: ENV_COLOR[env], fontWeight: 700 }}>
                {t[ENV_LABEL_KEY[env]]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {OPERATION_KEYS.map(op => (
            <tr key={op} style={{ borderTop: "1px solid var(--border)" }}>
              <td style={{ ...cellStyle, textAlign: "left" }}>{t[OP_LABEL_KEY[op]]}</td>
              {ENVIRONMENT_TIERS.map(env => (
                <td key={env} style={cellStyle}>
                  <select
                    value={draft[env][op]}
                    onChange={e => setCell(env, op, e.target.value as PermissionLevel)}
                    style={{ fontSize: 11, color: LEVEL_COLOR[draft[env][op]], fontWeight: 600 }}
                  >
                    {PERMISSION_LEVELS.map(level => (
                      <option key={level} value={level}>{t[PERMISSION_LABEL_KEY[level]]}</option>
                    ))}
                  </select>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}
