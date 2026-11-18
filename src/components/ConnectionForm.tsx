import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import Modal from "./Modal";
import { useI18n } from "../I18nProvider";
import { tpl } from "../i18n";
import type { ConnectionInfo, ConnectionInput, Security } from "../types";

interface Props {
  /** 編集対象。null なら新規 */
  initial: ConnectionInfo | null;
  onSaved: (info: ConnectionInfo) => void;
  onClose: () => void;
}

const DEFAULT_PORT: Record<Security, number> = { none: 389, starttls: 389, ldaps: 636 };

function errText(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
}

export default function ConnectionForm({ initial, onSaved, onClose }: Props) {
  const { t } = useI18n();
  const [name, setName] = useState(initial?.name ?? "");
  const [host, setHost] = useState(initial?.host ?? "");
  const [port, setPort] = useState(initial?.port ?? 389);
  const [security, setSecurity] = useState<Security>(initial?.security ?? "none");
  const [allowInvalid, setAllowInvalid] = useState(initial?.allowInvalidCerts ?? false);
  const [bindDn, setBindDn] = useState(initial?.bindDn ?? "");
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [baseDn, setBaseDn] = useState(initial?.baseDn ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, boolean>>({});

  const changeSecurity = (next: Security) => {
    // 既定ポートのままなら接続方式に合わせて切り替える
    if (port === DEFAULT_PORT[security]) setPort(DEFAULT_PORT[next]);
    setSecurity(next);
  };

  /** 入力値をコマンドの引数へ。パスワードは「入力あり」「削除」「変更なし」の 3 状態 */
  const buildInput = (): ConnectionInput => {
    let pw: string | undefined;
    if (clearPassword) pw = "";
    else if (password !== "") pw = password;
    return {
      id: initial?.id ?? null,
      name: name.trim(),
      host: host.trim(),
      port,
      security,
      allowInvalidCerts: allowInvalid,
      bindDn: bindDn.trim(),
      password: pw,
      baseDn: baseDn.trim(),
    };
  };

  const validate = () => {
    const e: Record<string, boolean> = {};
    if (!name.trim()) e.name = true;
    if (!host.trim()) e.host = true;
    if (!port || port < 1 || port > 65535) e.port = true;
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const test = async () => {
    if (!validate()) return;
    setBusy(true);
    setMessage(null);
    try {
      const contexts = await invoke<string[]>("test_connection", { input: buildInput() });
      setMessage({ ok: true, text: tpl(t.testOk, { contexts: contexts.join(", ") || "-" }) });
    } catch (e) {
      setMessage({ ok: false, text: `${t.testFailed}: ${errText(e)}` });
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!validate()) return;
    setBusy(true);
    setMessage(null);
    try {
      const saved = await invoke<ConnectionInfo>("save_connection", { input: buildInput() });
      onSaved(saved);
    } catch (e) {
      setMessage({ ok: false, text: errText(e) });
      setBusy(false);
    }
  };

  const invalid = (k: string) => (errors[k] ? { borderColor: "var(--red)" } : undefined);

  return (
    <Modal
      title={initial ? t.editConnection : t.newConnection}
      onClose={onClose}
      width={560}
      footer={
        <>
          {message && <span className={message.ok ? "msg-ok" : "msg-err"} style={{ marginRight: "auto" }}>{message.text}</span>}
          <button onClick={test} disabled={busy}>{t.test}</button>
          <button onClick={onClose} disabled={busy}>{t.cancel}</button>
          <button className="primary" onClick={save} disabled={busy}>{t.save}</button>
        </>
      }
    >
      <div className="field">
        <label>{t.connName}</label>
        <input value={name} onChange={e => setName(e.target.value)} style={invalid("name")} />
        {errors.name && <span className="msg-err">{t.required}</span>}
      </div>

      <div className="field-row">
        <div className="field">
          <label>{t.host}</label>
          <input value={host} onChange={e => setHost(e.target.value)} placeholder="ldap.example.com" style={invalid("host")} />
          {errors.host && <span className="msg-err">{t.required}</span>}
        </div>
        <div className="field" style={{ width: 96 }}>
          <label>{t.port}</label>
          <input type="number" min={1} max={65535} value={port} onChange={e => setPort(Number(e.target.value))} style={invalid("port")} />
        </div>
      </div>

      <div className="field-row">
        <div className="field">
          <label>{t.security}</label>
          <select value={security} onChange={e => changeSecurity(e.target.value as Security)}>
            <option value="none">{t.securityNone}</option>
            <option value="starttls">{t.securityStartTls}</option>
            <option value="ldaps">{t.securityLdaps}</option>
          </select>
        </div>
      </div>
      <label className="check">
        <input type="checkbox" checked={allowInvalid} onChange={e => setAllowInvalid(e.target.checked)} />
        {t.allowInvalidCerts}
      </label>

      <div className="field">
        <label>{t.bindDn}</label>
        <input value={bindDn} onChange={e => setBindDn(e.target.value)} placeholder="cn=admin,dc=example,dc=com" />
        <span className="hint">{t.bindDnHint}</span>
      </div>

      <div className="field">
        <label>{t.password}</label>
        <input
          type="password"
          value={password}
          disabled={clearPassword}
          onChange={e => setPassword(e.target.value)}
          placeholder={initial?.hasPassword ? t.passwordKeep : ""}
        />
        {initial?.hasPassword && (
          <label className="check">
            <input type="checkbox" checked={clearPassword} onChange={e => { setClearPassword(e.target.checked); setPassword(""); }} />
            {t.delete}
          </label>
        )}
      </div>

      <div className="field">
        <label>{t.baseDn}</label>
        <input value={baseDn} onChange={e => setBaseDn(e.target.value)} placeholder="dc=example,dc=com" />
        <span className="hint">{t.baseDnHint}</span>
      </div>
    </Modal>
  );
}
