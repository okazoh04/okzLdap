import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../I18nProvider";
import { usePolicy } from "../PolicyProvider";
import type { EnvironmentTier } from "../policy";
import { localizeError } from "../errors";
import { tpl } from "../i18n";
import type { Attr, AttrCandidate, EntryData } from "../types";
import SpecialAttrDialog, { isSpecialAttr, type Specials } from "./SpecialAttrDialog";
import { optionSuggestions } from "../attrOptions";
import SuggestInput from "./SuggestInput";

interface Props {
  connectionId: string;
  dn: string;
  /** 接続先の環境種別（環境ポリシーの判定に使う） */
  environment: EnvironmentTier;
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
  /** 名前を変えられない行（バイナリ属性・専用属性の既存行） */
  fixed: boolean;
}

/** 行 → 属性（名前は大文字小文字を無視して束ねる。空の行は捨てる。専用属性は専用ダイアログの管轄なので含めない） */
function rowsToAttrs(rows: Row[]): Attr[] {
  const out: Attr[] = [];
  const index = new Map<string, Attr>();
  for (const r of rows) {
    const name = r.name.trim();
    if (!name || isSpecialAttr(name)) continue;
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
  return attrs.flatMap(a => {
    // 専用属性は値を行に持たない（値欄のボタンから専用ダイアログで扱う）
    if (isSpecialAttr(a.name)) return [{ key: nextKey(), name: a.name, value: "", binary: a.binary, fixed: true }];
    return (a.values.length ? a.values : [""]).map(v => ({
      key: nextKey(), name: a.name, value: v, binary: a.binary, fixed: a.binary,
    }));
  });
}

/** 比較用の正規化（属性名・値の順序を無視） */
function normalize(attrs: Attr[]): string {
  return JSON.stringify(
    attrs
      .map(a => ({ n: a.name.toLowerCase(), v: [...a.values].sort(), b: a.binary }))
      .sort((x, y) => x.n.localeCompare(y.n)),
  );
}

function specialsOf(attrs: Attr[]): Specials {
  const pw = attrs.find(a => a.name.toLowerCase() === "userpassword");
  const photo = attrs.find(a => a.name.toLowerCase() === "jpegphoto");
  return { hasPassword: !!pw && pw.values.length > 0, photo: photo?.values[0] ?? null };
}

export default function EntryView({ connectionId, dn, environment, onStatus, onChanged, onDeleted }: Props) {
  const { guard } = usePolicy();
  const { t } = useI18n();
  const [original, setOriginal] = useState<Attr[] | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [specials, setSpecials] = useState<Specials>({ hasPassword: false, photo: null });
  /** 専用ダイアログで編集中の属性名 */
  const [dialogAttr, setDialogAttr] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** 追加できる属性の候補（null は未取得）と、候補パネルの開閉 */
  const [candidates, setCandidates] = useState<AttrCandidate[] | null>(null);
  const [assistError, setAssistError] = useState<string | null>(null);
  const [assistOpen, setAssistOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  /** 属性名を入力中の行（オプション補完の対象） */
  const [focusKey, setFocusKey] = useState<number | null>(null);
  const keyRef = useRef(0);
  const nextKey = useCallback(() => ++keyRef.current, []);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const data = await invoke<EntryData>("get_entry", { connectionId, dn });
      setSpecials(specialsOf(data.attributes));
      setOriginal(data.attributes.filter(a => !isSpecialAttr(a.name)));
      setRows(attrsToRows(data.attributes, nextKey));
    } catch (e) {
      setLoadError(localizeError(t, e));
    }
  }, [connectionId, dn, nextKey]);

  /** 専用属性の状態だけを取り直す（未保存の汎用編集は残す） */
  const reloadSpecials = useCallback(async () => {
    try {
      const data = await invoke<EntryData>("get_entry", { connectionId, dn });
      setSpecials(specialsOf(data.attributes));
    } catch (e) {
      onStatus(localizeError(t, e), false);
    }
  }, [connectionId, dn, onStatus]);

  /** 画面上の objectClass の値（追加候補の根拠。未保存の編集も反映する） */
  const ocList = [...new Set(
    rows.filter(r => r.name.trim().toLowerCase() === "objectclass").map(r => r.value.trim()).filter(Boolean),
  )].sort();
  const ocKey = ocList.join("\n");
  const presentNames = new Set(rows.map(r => r.name.trim().toLowerCase()).filter(Boolean));
  /** 単一値で既に設定済みの属性は候補から外す */
  /** 入力中の属性名に「;」があれば、オプション（lang-ja, phonetic など）を付けた候補に切り替える */
  const focusedName = rows.find(r => r.key === focusKey)?.name ?? "";
  const optionList = optionSuggestions(focusedName, rows.map(r => r.name));
  const nameList = optionList ?? (candidates ?? []).map(c => c.name);
  const visible = (candidates ?? []).filter(c => !(c.single && presentNames.has(c.name.toLowerCase())));

  useEffect(() => { load(); }, [load]);

  /** objectClass が変わるたびにスキーマ由来の候補を取り直す（サーバー側でスキーマは接続ごとにキャッシュ済み） */
  useEffect(() => {
    if (!ocKey) {
      setCandidates(null);
      setAssistError(null);
      return;
    }
    let cancelled = false;
    setAssistError(null);
    invoke<AttrCandidate[]>("list_attr_candidates", { connectionId, objectClasses: ocKey.split("\n") })
      .then(list => { if (!cancelled) setCandidates(list); })
      .catch(e => { if (!cancelled) { setCandidates([]); setAssistError(localizeError(t, e)); } });
    return () => { cancelled = true; };
  }, [connectionId, ocKey]);

  const dirty = original !== null && normalize(rowsToAttrs(rows)) !== normalize(original);


  const update = (key: number, patch: Partial<Row>) =>
    setRows(rs => rs.map(r => (r.key === key ? { ...r, ...patch } : r)));
  const removeRow = (key: number) => setRows(rs => rs.filter(r => r.key !== key));
  const addRow = () => setRows(rs => [...rs, { key: nextKey(), name: "", value: "", binary: false, fixed: false }]);
  /** 候補から属性行を追加する（名前だけ入った行になる） */
  const addAttr = (name: string) => {
    const key = nextKey();
    setRows(rs => [...rs, { key, name, value: "", binary: false, fixed: false }]);
  };

  const revert = () => {
    if (original) setRows(attrsToRows(original, nextKey));
  };

  const save = async () => {
    if (!original) return;
    if (!(await guard(environment, "modifyEntry"))) return;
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
      onStatus(localizeError(t, e), false);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!(await guard(environment, "deleteEntry"))) return;
    if (!window.confirm(tpl(t.confirmDeleteEntry, { dn }))) return;
    setBusy(true);
    try {
      await invoke("delete_entry", { connectionId, dn });
      onStatus(t.entryDeleted, true);
      onDeleted(dn);
    } catch (e) {
      onStatus(localizeError(t, e), false);
      setBusy(false);
    }
  };

  /** 専用属性の値欄に出す状態表示 */
  const specialPresent = (name: string) =>
    name.toLowerCase() === "userpassword" ? specials.hasPassword : specials.photo !== null;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div className="dn-line">
        <span className="dn-label">{t.dn}:</span>
        <span className="dn-value" title={dn}>{dn}</span>
        <span style={{ flex: 1 }} />
        {dirty && <span className="hint">{t.unsaved}</span>}
        <button
          onClick={() => { if (!dirty || window.confirm(t.confirmDiscardChanges)) load(); }}
          disabled={busy}
          title={t.reloadHint}
        >{t.reload}</button>
        <button onClick={revert} disabled={!dirty || busy} title={t.revertHint}>{t.revert}</button>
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
                    {r.fixed ? (
                      <span className="mono muted">{r.name}</span>
                    ) : (
                      <SuggestInput
                        className="mono"
                        value={r.name}
                        options={r.key === focusKey ? nameList : []}
                        onChange={v => update(r.key, { name: v })}
                        onFocus={() => setFocusKey(r.key)}
                      />
                    )}
                  </td>
                  <td>
                    {isSpecialAttr(r.name) ? (
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span className="hint">{specialPresent(r.name) ? t.valueSet : t.valueNotSet}</span>
                        <button onClick={() => setDialogAttr(r.name)} disabled={busy}>{t.editValue}</button>
                      </div>
                    ) : r.binary ? (
                      <span className="hint" title={r.value}>{t.binaryReadOnly}</span>
                    ) : (
                      <input className="mono" value={r.value} onChange={e => update(r.key, { value: e.target.value })} />
                    )}
                  </td>
                  <td style={{ textAlign: "center" }}>
                    <button
                      className="tab-close"
                      title={t.deleteRow}
                      disabled={r.fixed}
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
            <button onClick={() => setAssistOpen(v => !v)} style={{ marginLeft: 8 }} disabled={busy}>
              {assistOpen ? t.attrAssistHide : t.attrAssistShow}
            </button>
          </div>
        )}
        {original && assistOpen && (
          <div style={{ padding: "6px 8px 10px", borderTop: "1px solid var(--border)" }}>
            <div className="hint" style={{ marginBottom: 6 }}>
              {t.attrAssistTitle}　* = {t.attrAssistRequired}
            </div>
            {ocList.length === 0 ? (
              <div className="hint">{t.attrAssistNoClass}</div>
            ) : assistError ? (
              <div className="msg-err">{t.attrAssistUnavailable}: {assistError}</div>
            ) : candidates === null ? (
              <div className="hint">{t.attrAssistLoading}</div>
            ) : visible.length === 0 ? (
              <div className="hint">{t.attrAssistEmpty}</div>
            ) : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {visible.map(c => (
                  <button
                    key={c.name}
                    className="mono"
                    onClick={() => addAttr(c.name)}
                    disabled={busy}
                    title={c.required ? t.attrAssistRequired : c.name}
                    style={{
                      fontSize: 12,
                      padding: "2px 8px",
                      borderColor: c.required ? "var(--accent)" : undefined,
                      color: c.required ? "var(--accent)" : undefined,
                    }}
                  >
                    {c.required ? "* " : ""}{c.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {dialogAttr && (
        <SpecialAttrDialog
          connectionId={connectionId}
          environment={environment}
          dn={dn}
          attr={dialogAttr}
          specials={specials}
          onClose={() => setDialogAttr(null)}
          onChanged={reloadSpecials}
        />
      )}
    </div>
  );
}
