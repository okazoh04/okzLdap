import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import Modal from "./Modal";
import { useI18n } from "../I18nProvider";
import { usePolicy } from "../PolicyProvider";
import type { EnvironmentTier } from "../policy";
import { localizeError } from "../errors";
import { tpl } from "../i18n";
import type { Attr } from "../types";

interface Props {
  connectionId: string;
  /** 接続先の環境種別（環境ポリシーの判定に使う） */
  environment: EnvironmentTier;
  /** 親 DN。新規 DN の初期値（"uid=," + 親） */
  parentDn: string;
  onCreated: (dn: string) => void;
  onClose: () => void;
}

/** 「名前: 値」の行をパース。空行は無視し、形式が違う行は行番号付きで返す */
export function parseAttrLines(text: string): { attrs: Attr[]; bad: string | null } {
  const map = new Map<string, Attr>();
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const i = line.indexOf(":");
    if (i <= 0) return { attrs: [], bad: line };
    const name = line.slice(0, i).trim();
    const value = line.slice(i + 1).trim();
    if (!name) return { attrs: [], bad: line };
    const key = name.toLowerCase();
    const a = map.get(key) ?? { name, values: [], binary: false };
    if (value) a.values.push(value);
    map.set(key, a);
  }
  return { attrs: [...map.values()].filter(a => a.values.length > 0), bad: null };
}

export default function NewEntryDialog({ connectionId, parentDn, environment, onCreated, onClose }: Props) {
  const { guard } = usePolicy();
  const { t } = useI18n();
  const [dn, setDn] = useState(parentDn ? `uid=,${parentDn}` : "");
  const [attrs, setAttrs] = useState("objectClass: inetOrgPerson\ncn: \nsn: ");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setError(null);
    if (!dn.trim()) { setError(t.required); return; }
    const parsed = parseAttrLines(attrs);
    if (parsed.bad !== null) { setError(tpl(t.invalidLine, { line: parsed.bad })); return; }
    if (!(await guard(environment, "addEntry"))) return;
    setBusy(true);
    try {
      await invoke("add_entry", { connectionId, dn: dn.trim(), attributes: parsed.attrs });
      onCreated(dn.trim());
    } catch (e) {
      setError(localizeError(t, e));
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t.newEntryTitle}
      onClose={onClose}
      width={600}
      footer={
        <>
          {error && <span className="msg-err" style={{ marginRight: "auto" }}>{error}</span>}
          <button onClick={onClose} disabled={busy}>{t.cancel}</button>
          <button className="primary" onClick={create} disabled={busy}>{t.create}</button>
        </>
      }
    >
      <div className="field">
        <label>{t.newEntryDn}</label>
        <input className="mono" value={dn} onChange={e => setDn(e.target.value)} autoFocus />
      </div>
      <div className="field">
        <label>{t.newEntryAttrs}</label>
        <textarea className="mono" value={attrs} onChange={e => setAttrs(e.target.value)} spellCheck={false} />
      </div>
    </Modal>
  );
}
