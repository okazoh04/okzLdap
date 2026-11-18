import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../I18nProvider";
import { tpl } from "../i18n";
import type { Attr, EntryData } from "../types";

interface Props {
  connectionId: string;
  dn: string;
  onStatus: (text: string, ok: boolean) => void;
  /** 保存・削除後に親のツリーを更新させる */
  onChanged: (dn: string) => void;
  onDeleted: (dn: string) => void;
}

/** 画面上の 1 行（属性 1 値に対応）。同じ属性名の行が連続して並ぶ */
interface Row {
  key: number;
  name: string;
  value: string;
  binary: boolean;
}

/** 行 → 属性（名前は大文字小文字を無視して束ねる。空の行は捨てる） */
function rowsToAttrs(rows: Row[]): Attr[] {
  const out: Attr[] = [];
  const index = new Map<string, Attr>();
  for (const r of rows) {
    const name = r.name.trim();
    if (!name) continue;
    let a = index.get(name.toLowerCase());
    if (!a) {
      a = { name, values: [], binary: false };
      index.set(name.toLowerCase(), a);
      out.push(a);
    }
    if (r.value !== "") a.values.push(r.value);
    if (r.binary) a.binary = true;
  }
  return out.filter(a => a.values.length > 0);
}

function attrsToRows(attrs: Attr[], nextKey: () => number): Row[] {
  return attrs.flatMap(a =>
    (a.values.length ? a.values : [""]).map(v => ({ key: nextKey(), name: a.name, value: v, binary: a.binary })),
  );
}

/** 比較用の正規化（属性名・値の順序を無視） */
function normalize(attrs: Attr[]): string {
  return JSON.stringify(
    attrs
      .map(a => ({ n: a.name.toLowerCase(), v: [...a.values].sort(), b: a.binary }))
      .sort((x, y) => x.n.localeCompare(y.n)),
  );
}

export default function EntryView({ connectionId, dn, onStatus, onChanged, onDeleted }: Props) {
  const { t } = useI18n();
  const [original, setOriginal] = useState<Attr[] | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef(0);
  const nextKey = useCallback(() => ++keyRef.current, []);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await invoke<EntryData>("get_entry", { connectionId, dn });
      setOriginal(data.attributes);
      setRows(attrsToRows(data.attributes, nextKey));
    } catch (e) {
      setLoadError(String(e));
    }
  }, [connectionId, dn, nextKey]);

  useEffect(() => { load(); }, [load]);

  const dirty = original !== null && normalize(rowsToAttrs(rows)) !== normalize(original);

  const update = (key: number, patch: Partial<Row>) =>
    setRows(rs => rs.map(r => (r.key === key ? { ...r, ...patch } : r)));
  const removeRow = (key: number) => setRows(rs => rs.filter(r => r.key !== key));
  const addRow = () => setRows(rs => [...rs, { key: nextKey(), name: "", value: "", binary: false }]);

  const revert = () => {
    if (original) setRows(attrsToRows(original, nextKey));
  };

  const save = async () => {
    if (!original) return;
    setBusy(true);
    try {
      const count = await invoke<number>("save_entry", {
        connectionId,
        dn,
        original,
        updated: rowsToAttrs(rows),
      });
      onStatus(count > 0 ? tpl(t.saveDone, { count }) : t.noChanges, true);
      await load();
      onChanged(dn);
    } catch (e) {
      onStatus(String(e), false);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!window.confirm(tpl(t.confirmDeleteEntry, { dn }))) return;
    setBusy(true);
    try {
      await invoke("delete_entry", { connectionId, dn });
      onStatus(t.entryDeleted, true);
      onDeleted(dn);
    } catch (e) {
      onStatus(String(e), false);
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div className="dn-line">
        <span className="dn-label">{t.dn}:</span>
        <span className="dn-value" title={dn}>{dn}</span>
        <span style={{ flex: 1 }} />
        {dirty && <span className="hint">{t.unsaved}</span>}
        <button onClick={load} disabled={busy}>{t.reload}</button>
        <button onClick={revert} disabled={!dirty || busy}>{t.revert}</button>
        <button className="primary" onClick={save} disabled={!dirty || busy}>{t.save}</button>
        <button className="danger" onClick={remove} disabled={busy}>{t.deleteEntry}</button>
      </div>

      <div style={{ flex: 1, overflow: "auto", minHeight: 0 }}>
        {loadError && <div className="msg-err" style={{ padding: 12 }}>{loadError}</div>}
        {original && (
          <table className="grid">
            <colgroup>
              <col style={{ width: "32%" }} />
              <col />
              <col style={{ width: 36 }} />
            </colgroup>
            <thead>
              <tr>
                <th>{t.attribute}</th>
                <th>{t.value}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.key}>
                  <td>
                    {r.binary ? (
                      <span className="mono muted">{r.name}</span>
                    ) : (
                      <input className="mono" value={r.name} onChange={e => update(r.key, { name: e.target.value })} />
                    )}
                  </td>
                  <td>
                    {r.binary ? (
                      <span className="hint" title={r.value}>{t.binaryReadOnly}</span>
                    ) : (
                      <input className="mono" value={r.value} onChange={e => update(r.key, { value: e.target.value })} />
                    )}
                  </td>
                  <td style={{ textAlign: "center" }}>
                    <button
                      className="tab-close"
                      title={t.deleteRow}
                      disabled={r.binary}
                      onClick={() => removeRow(r.key)}
                    >
                      ×
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {original && (
          <div style={{ padding: "6px 8px" }}>
            <button onClick={addRow}>+ {t.addRow}</button>
          </div>
        )}
      </div>
    </div>
  );
}
