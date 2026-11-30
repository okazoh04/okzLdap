import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../I18nProvider";
import { localizeError } from "../errors";
import { tpl } from "../i18n";
import { rdnOf, type EntrySummary, type Scope, type SearchResult } from "../types";
import { compareDn, compareRdn } from "../sort";
import FilterBuilder from "./FilterBuilder";

interface Props {
  connectionId: string;
  /** 初期値（ツリーの「この下を検索」から開いたとき） */
  initialBase: string;
  initialScope: Scope;
  initialFilter: string;
  /** 候補として出す基点 DN */
  bases: string[];
  onOpenEntry: (dn: string) => void;
  onStatus: (text: string, ok: boolean) => void;
}


export default function SearchView({ connectionId, initialBase, initialScope, initialFilter, bases, onOpenEntry, onStatus }: Props) {
  const { t } = useI18n();
  const [base, setBase] = useState(initialBase);
  const [scope, setScope] = useState<Scope>(initialScope);
  const [filter, setFilter] = useState(initialFilter);
  const [results, setResults] = useState<EntrySummary[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sortKey, setSortKey] = useState<"name" | "dn">("name");
  const [sortAsc, setSortAsc] = useState(true);
  const [showBuilder, setShowBuilder] = useState(false);
  const [attrNames, setAttrNames] = useState<string[]>([]);

  /** 属性名の入力補完。スキーマが読めなければ補完なしで使える */
  useEffect(() => {
    invoke<string[]>("list_attr_names", { connectionId })
      .then(setAttrNames)
      .catch(() => setAttrNames([]));
  }, [connectionId]);

  /** 結果を並べ替えて表示する（列見出しのクリックで切り替え） */
  const sorted = useMemo(() => {
    if (!results) return null;
    const out = [...results].sort((a, b) => (sortKey === "name" ? compareRdn(a.dn, b.dn) : compareDn(a.dn, b.dn)));
    return sortAsc ? out : out.reverse();
  }, [results, sortKey, sortAsc]);

  const sortBy = (key: "name" | "dn") => {
    if (key === sortKey) setSortAsc(v => !v);
    else { setSortKey(key); setSortAsc(true); }
  };
  const mark = (key: "name" | "dn") => (sortKey === key ? (sortAsc ? " ▲" : " ▼") : "");

  const run = async () => {
    setBusy(true);
    try {
      const res = await invoke<SearchResult>("search_entries", { connectionId, base, scope, filter });
      setResults(res.entries);
      setTruncated(res.truncated);
    } catch (e) {
      setResults(null);
      setTruncated(false);
      onStatus(localizeError(t, e), false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div className="toolbar">
        <span style={{ fontWeight: 600, color: "var(--text-sub)" }}>{t.searchTitle}</span>
        <div className="field" style={{ width: 280 }}>
          <input
            list={`bases-${connectionId}`}
            value={base}
            onChange={e => setBase(e.target.value)}
            placeholder={t.searchBase}
            className="mono"
            onKeyDown={e => { if (e.key === "Enter") run(); }}
          />
          <datalist id={`bases-${connectionId}`}>
            {bases.map(b => <option key={b} value={b} />)}
          </datalist>
        </div>
        <select value={scope} onChange={e => setScope(e.target.value as Scope)} title={t.scope}>
          <option value="base">{t.scopeBase}</option>
          <option value="one">{t.scopeOne}</option>
          <option value="sub">{t.scopeSub}</option>
        </select>
        <input
          className="mono"
          style={{ width: 260 }}
          value={filter}
          onChange={e => setFilter(e.target.value)}
          placeholder="(objectClass=*)"
          title={t.filter}
          onKeyDown={e => { if (e.key === "Enter") run(); }}
        />
        <button onClick={() => setShowBuilder(v => !v)}>{t.filterBuilderToggle}</button>
        <button className="primary" onClick={run} disabled={busy}>{t.runSearch}</button>
        {results && <span className="hint">{tpl(t.results, { count: results.length })}</span>}
        {results && truncated && <span className="hint" style={{ color: "var(--yellow)" }}>{t.resultLimitHint}</span>}
      </div>
      {showBuilder && (
        <FilterBuilder attrNames={attrNames} onApply={f => { setFilter(f); setShowBuilder(false); }} />
      )}

      <div style={{ flex: 1, overflow: "auto", minHeight: 0 }}>
        {results && results.length === 0 && <div className="muted" style={{ padding: 12 }}>{t.noResults}</div>}
        {results && results.length > 0 && (
          <table className="grid">
            <colgroup>
              <col style={{ width: 220 }} />
              <col />
              <col style={{ width: 90 }} />
            </colgroup>
            <thead>
              <tr>
                <th onClick={() => sortBy("name")} title={t.sortHint} style={{ cursor: "pointer" }}>{t.nameColumn}{mark("name")}</th>
                <th onClick={() => sortBy("dn")} title={t.sortHint} style={{ cursor: "pointer" }}>{t.dn}{mark("dn")}</th>
                <th>{t.childrenColumn}</th>
              </tr>
            </thead>
            <tbody>
              {(sorted ?? []).map(r => (
                <tr key={r.dn} className="clickable"onClick={() => onOpenEntry(r.dn)}>
                  <td className="ellipsis">{rdnOf(r.dn)}</td>
                  <td className="mono ellipsis" title={r.dn}>{r.dn}</td>
                  <td className="muted">
                    {r.hasChildren === null ? "" : r.hasChildren ? t.hasChildrenYes : t.hasChildrenNo}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
