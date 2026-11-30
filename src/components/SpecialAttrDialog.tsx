import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../I18nProvider";
import { usePolicy } from "../PolicyProvider";
import type { EnvironmentTier } from "../policy";
import { localizeError } from "../errors";
import Modal from "./Modal";

/** 値欄から専用ダイアログで編集する属性名（小文字で比較） */
export const SPECIAL_ATTRS = ["userpassword", "jpegphoto"];
export const isSpecialAttr = (name: string) => SPECIAL_ATTRS.includes(name.toLowerCase());

/** 写真の上限（backend の PHOTO_MAX_BYTES と一致させる） */
const PHOTO_MAX_BYTES = 1024 * 1024;

/** 専用属性の現在の状態（エントリ取得時に作る） */
export interface Specials {
  /** userPassword が値を持つか（値そのものは表示しない） */
  hasPassword: boolean;
  /** jpegPhoto の base64（未設定なら null） */
  photo: string | null;
}

interface Props {
  /** 接続先の環境種別（環境ポリシーの判定に使う） */
  environment: EnvironmentTier;
  connectionId: string;
  dn: string;
  /** 編集対象の属性名（userPassword / jpegPhoto） */
  attr: string;
  specials: Specials;
  onClose: () => void;
  /** 変更後に専用属性の状態だけを再取得させる（未保存の汎用編集は残す） */
  onChanged: () => void;
}

interface Msg { text: string; ok: boolean }

function MsgLine({ msg }: { msg: Msg | null }) {
  if (!msg) return null;
  return <div className={msg.ok ? "msg-ok" : "msg-err"}>{msg.text}</div>;
}

/** 属性 1 つ分の編集ダイアログ。変更は即時にサーバーへ反映する（Apache Directory Studio の値エディタと同様に属性単位） */
export default function SpecialAttrDialog(props: Props) {
  const isPassword = props.attr.toLowerCase() === "userpassword";
  return isPassword ? <PasswordDialog {...props} /> : <PhotoDialog {...props} />;
}

function PasswordDialog({ connectionId, dn, specials, onClose, onChanged, environment }: Props) {
  const { guard } = usePolicy();
  const { t } = useI18n();
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [verifyInput, setVerifyInput] = useState("");
  const [verifyResult, setVerifyResult] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } catch (e) { setMsg({ text: localizeError(t, e), ok: false }); } finally { setBusy(false); }
  };

  const setPassword = () => run(async () => {
    if (!next) return setMsg({ text: t.passwordEmpty, ok: false });
    if (next !== confirm) return setMsg({ text: t.passwordMismatch, ok: false });
    if (!(await guard(environment, "changePassword"))) return;
    await invoke("set_password", { connectionId, dn, password: next });
    setNext("");
    setConfirm("");
    setVerifyResult(null);
    setMsg({ text: t.passwordSaved, ok: true });
    onChanged();
  });

  const removePassword = () => run(async () => {
    if (!window.confirm(t.confirmDeletePassword)) return;
    if (!(await guard(environment, "changePassword"))) return;
    await invoke("set_password", { connectionId, dn, password: null });
    setVerifyResult(null);
    setMsg({ text: t.passwordDeleted, ok: true });
    onChanged();
  });

  const verify = () => run(async () => {
    if (!verifyInput) return setMsg({ text: t.passwordEmpty, ok: false });
    const ok = await invoke<boolean>("verify_password", { connectionId, dn, password: verifyInput });
    setVerifyResult(ok);
    setMsg(null);
  });

  return (
    <Modal
      title={`${t.passwordDialogTitle}`}
      onClose={onClose}
      width={460}
      footer={
        <>
          {specials.hasPassword && <button className="danger" onClick={removePassword} disabled={busy}>{t.passwordDelete}</button>}
          <span className="dlg-spacer" />
          <button onClick={onClose}>{t.close}</button>
        </>
      }
    >
      <p className="hint">{specials.hasPassword ? t.passwordStatusSet : t.passwordStatusNotSet}</p>

      <section className="dlg-section">
        <div className="dlg-title">{t.passwordSetSection}</div>
        <div className="field">
          <label>{t.passwordNew}</label>
          <input type="password" autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} />
        </div>
        <div className="field">
          <label>{t.passwordConfirm}</label>
          <input type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} />
        </div>
        <div className="dlg-actions"><button className="primary" onClick={setPassword} disabled={busy || !next}>{t.passwordSetButton}</button></div>
      </section>

      <section className="dlg-section">
        <div className="dlg-title">{t.passwordVerifySection}</div>
        <div className="field">
          <label>{t.passwordVerifyInput}</label>
          <input
            type="password"
            autoComplete="off"
            value={verifyInput}
            onChange={e => { setVerifyInput(e.target.value); setVerifyResult(null); }}
          />
        </div>
        <div className="dlg-actions">
          <button onClick={verify} disabled={busy || !verifyInput || !specials.hasPassword}>{t.passwordVerifyButton}</button>
          {verifyResult !== null && (
            <span className={verifyResult ? "msg-ok" : "msg-err"}>
              {verifyResult ? t.passwordVerifyMatch : t.passwordVerifyMismatch}
            </span>
          )}
        </div>
      </section>

      <MsgLine msg={msg} />
    </Modal>
  );
}

/** ArrayBuffer → base64（大きな画像でも引数の上限に当たらないよう分割して変換） */
function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function PhotoDialog({ connectionId, dn, specials, onClose, onChanged, environment }: Props) {
  const { guard } = usePolicy();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg | null>(null);

  const apply = async (data: string | null, okText: string) => {
    setBusy(true);
    try {
      if (!(await guard(environment, "changePhoto"))) return;
      await invoke("set_photo", { connectionId, dn, data });
      setMsg({ text: okText, ok: true });
      onChanged();
    } catch (e) {
      setMsg({ text: localizeError(t, e), ok: false });
    } finally {
      setBusy(false);
    }
  };

  const choose = async (file: File | undefined) => {
    if (!file) return;
    const isJpeg = file.type === "image/jpeg" || /\.jpe?g$/i.test(file.name);
    if (!isJpeg) return setMsg({ text: t.photoNotJpeg, ok: false });
    if (file.size > PHOTO_MAX_BYTES) return setMsg({ text: t.photoTooLarge, ok: false });
    await apply(toBase64(await file.arrayBuffer()), t.photoSaved);
  };

  const remove = () => {
    if (!window.confirm(t.confirmDeletePhoto)) return;
    void apply(null, t.photoDeleted);
  };

  return (
    <Modal
      title={t.photoDialogTitle}
      onClose={onClose}
      width={420}
      footer={
        <>
          {specials.photo && <button className="danger" onClick={remove} disabled={busy}>{t.photoDelete}</button>}
          <span className="dlg-spacer" />
          <button onClick={onClose}>{t.close}</button>
        </>
      }
    >
      <div style={{ display: "flex", gap: 16, alignItems: "flex-start" }}>
        {specials.photo ? (
          <img
            alt="photo"
            src={`data:image/jpeg;base64,${specials.photo}`}
            style={{ width: 160, height: 160, objectFit: "cover", borderRadius: 4, border: "1px solid var(--border)" }}
          />
        ) : (
          <div className="hint" style={{ width: 160, height: 160, display: "flex", alignItems: "center", justifyContent: "center", border: "1px dashed var(--border)", borderRadius: 4 }}>
            {t.photoNone}
          </div>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <label className="file-pick">
            {busy ? t.loading : t.photoChoose}
            <input
              type="file"
              accept="image/jpeg"
              disabled={busy}
              style={{ display: "none" }}
              onChange={e => { void choose(e.target.files?.[0]); e.target.value = ""; }}
            />
          </label>
          <span className="hint">{t.photoHint}</span>
        </div>
      </div>
      <MsgLine msg={msg} />
    </Modal>
  );
}
