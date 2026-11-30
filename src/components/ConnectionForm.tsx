import { useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import Modal from "./Modal";
import { useI18n } from "../I18nProvider";
import { localizeError } from "../errors";
import { tpl } from "../i18n";
import type { ConnectionInfo, ConnectionInput, Security, SshInput } from "../types";
import { toEnvironment, type EnvironmentTier } from "../policy";

interface Props {
  /** 編集対象。null なら新規 */
  initial: ConnectionInfo | null;
  onSaved: (info: ConnectionInfo) => void;
  onClose: () => void;
}

const DEFAULT_PORT: Record<Security, number> = { none: 389, starttls: 389, ldaps: 636 };

export default function ConnectionForm({ initial, onSaved, onClose }: Props) {
  const { t } = useI18n();
  const [name, setName] = useState(initial?.name ?? "");
  const [host, setHost] = useState(initial?.host ?? "");
  const [port, setPort] = useState(initial?.port ?? 389);
  const [security, setSecurity] = useState<Security>(initial?.security ?? "none");
  const [environment, setEnvironment] = useState<EnvironmentTier>(toEnvironment(initial?.environment));
  const [allowInvalid, setAllowInvalid] = useState(initial?.allowInvalidCerts ?? false);
  const [bindDn, setBindDn] = useState(initial?.bindDn ?? "");
  const [password, setPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [baseDn, setBaseDn] = useState(initial?.baseDn ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, boolean>>({});
  const [sshOn, setSshOn] = useState(initial?.ssh?.enabled ?? false);
  const [sshHost, setSshHost] = useState(initial?.ssh?.host ?? "");
  const [sshPort, setSshPort] = useState(initial?.ssh?.port ?? 22);
  const [sshUser, setSshUser] = useState(initial?.ssh?.username ?? "");
  const [keyFile, setKeyFile] = useState(initial?.ssh?.keyFile ?? "");
  const [sshPassword, setSshPassword] = useState("");
  const [clearSshPassword, setClearSshPassword] = useState(false);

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
      environment,
      ssh: buildSsh(),
    };
  };

  /** SSH 設定。パスワードの 3 状態は LDAP パスワードと同じ */
  const buildSsh = (): SshInput => {
    let pw: string | undefined;
    if (clearSshPassword) pw = "";
    else if (sshPassword !== "") pw = sshPassword;
    return {
      enabled: sshOn,
      host: sshHost.trim(),
      port: sshPort,
      username: sshUser.trim(),
      keyFile: keyFile.trim(),
      password: pw,
    };
  };

  /** 秘密鍵ファイルを選ぶ（OS のファイル選択ダイアログ） */
  const browseKeyFile = async () => {
    try {
      const path = await invoke<string | null>("pick_key_file");
      if (path) setKeyFile(path);
    } catch (e) {
      setMessage({ ok: false, text: localizeError(t, e) });
    }
  };

  const validate = () => {
    const e: Record<string, boolean> = {};
    if (!name.trim()) e.name = true;
    if (!host.trim()) e.host = true;
    if (!port || port < 1 || port > 65535) e.port = true;
    if (sshOn) {
      if (!sshHost.trim()) e.sshHost = true;
      if (!sshPort || sshPort < 1 || sshPort > 65535) e.sshPort = true;
      const hasStoredPw = !!initial?.ssh?.hasPassword && !clearSshPassword;
      if (!keyFile.trim() && sshPassword === "" && !hasStoredPw) e.sshAuth = true;
      if (e.sshAuth) setMessage({ ok: false, text: t.sshNeedAuth });
    }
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
      setMessage({ ok: false, text: `${t.testFailed}: ${localizeError(t, e)}` });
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
      setMessage({ ok: false, text: localizeError(t, e) });
      setBusy(false);
    }
  };

  const invalid = (k: string) => (errors[k] ? { borderColor: "var(--red)" } : undefined);

  return (
    <Modal
      title={initial ? t.editConnection : t.newConnection}
      onClose={onClose}
      width={500}
      footer={
        <>
          {message && <span className={message.ok ? "msg-ok" : "msg-err"} style={{ marginRight: "auto" }}>{message.text}</span>}
          <button onClick={test} disabled={busy}>{t.test}</button>
          <button onClick={onClose} disabled={busy}>{t.cancel}</button>
          <button className="primary" onClick={save} disabled={busy}>{t.save}</button>
        </>
      }
    >
      <FormSection title={t.sectionBasic}>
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
        <div className="field">
          <label>{t.security}</label>
          <select value={security} onChange={e => changeSecurity(e.target.value as Security)}>
            <option value="none">{t.securityNone}</option>
            <option value="starttls">{t.securityStartTls}</option>
            <option value="ldaps">{t.securityLdaps}</option>
          </select>
        </div>
        <div className="field">
          <label>{t.labelEnvironment}</label>
          <select value={environment} onChange={e => setEnvironment(e.target.value as EnvironmentTier)}>
            <option value="production">{t.envProduction}</option>
            <option value="staging">{t.envStaging}</option>
            <option value="development">{t.envDevelopment}</option>
          </select>
        </div>
      </FormSection>

      <FormSection title={t.sectionAuth}>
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
      </FormSection>

      <FormSection title={t.sectionSearch}>
        <div className="field">
          <label>{t.baseDn}</label>
          <input value={baseDn} onChange={e => setBaseDn(e.target.value)} placeholder="dc=example,dc=com" />
          <span className="hint">{t.baseDnHint}</span>
        </div>
      </FormSection>

      <FormSection title={t.sectionTls}>
        <label className="check">
          <input type="checkbox" checked={allowInvalid} onChange={e => setAllowInvalid(e.target.checked)} />
          {t.allowInvalidCerts}
        </label>
      </FormSection>

      <FormSection title={t.sectionSsh}>
        <label className="check">
          <input type="checkbox" checked={sshOn} onChange={e => setSshOn(e.target.checked)} />
          {t.sshEnable}
        </label>
        {sshOn && (
          <>
            <div className="field-row">
              <div className="field">
                <label>{t.sshHost}</label>
                <input value={sshHost} onChange={e => setSshHost(e.target.value)} placeholder="bastion.example.com" style={invalid("sshHost")} />
                {errors.sshHost && <span className="msg-err">{t.required}</span>}
              </div>
              <div className="field" style={{ width: 96 }}>
                <label>{t.sshPort}</label>
                <input type="number" min={1} max={65535} value={sshPort} onChange={e => setSshPort(Number(e.target.value))} style={invalid("sshPort")} />
              </div>
            </div>
            <div className="field">
              <label>{t.sshUsername}</label>
              <input value={sshUser} onChange={e => setSshUser(e.target.value)} />
            </div>
            <div className="field">
              <label>{t.sshKeyFile}</label>
              <div style={{ display: "flex", gap: 6 }}>
                <input value={keyFile} onChange={e => setKeyFile(e.target.value)} placeholder="~/.ssh/id_ed25519" style={{ flex: 1 }} />
                <button onClick={browseKeyFile} disabled={busy}>{t.sshKeyFileBrowse}</button>
              </div>
            </div>
            <div className="field">
              <label>{t.sshPassword}</label>
              <input
                type="password"
                value={sshPassword}
                disabled={clearSshPassword}
                onChange={e => setSshPassword(e.target.value)}
                placeholder={initial?.ssh?.hasPassword ? t.sshPasswordKeep : ""}
                style={invalid("sshAuth")}
              />
              {initial?.ssh?.hasPassword && (
                <label className="check">
                  <input type="checkbox" checked={clearSshPassword} onChange={e => { setClearSshPassword(e.target.checked); setSshPassword(""); }} />
                  {t.delete}
                </label>
              )}
              <span className="hint">{t.sshHint}</span>
              <span className="hint">{t.sshTlsHint}</span>
            </div>
          </>
        )}
      </FormSection>
    </Modal>
  );
}

/** okzMongo の接続フォームと同じ、大文字の小見出しで区切るセクション */
function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="form-section">
      <div className="form-section-title">{title}</div>
      {children}
    </section>
  );
}
