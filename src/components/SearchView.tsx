import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../I18nProvider";
import { localizeError } from "../errors";
import { tpl } from "../i18n";
import { rdnOf, type EntrySummary, type Scope } from "../types";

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

const LIMIT = 500;

export default function SearchView({ connectionId, initialBase, initialScope, initialFilter, bases, onOpenEntry, onStatus }: Props) {
  const { t } = useI18n();
  const [base, setBase] = useState(initialBase);
  const [scope, setScope] = useState<Scope>(initialScope);
  const [filter, setFilter] = useState(initialFilter);
  const [results, setResults] = useState<EntrySummary[] | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    try {
      const rs = await invoke<EntrySummary[]>("search_entries", { connectionId, base, scope, filter });
      setResults(rs);
    } catch (e) {
      setResults(null);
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
        <button className="primary" onClick={run} disabled={busy}>{t.runSearch}</button>
        {results && <span className="hint">{tpl(t.results, { count: results.length })}</span>}
        {results && results.length >= LIMIT && <span className="hint" style={{ color: "var(--yellow)" }}>{t.resultLimitHint}</span>}
      </div>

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
                <th>{t.nameColumn}</th>
                <th>{t.dn}</th>
                <th>{t.childrenColumn}</th>
              </tr>
            </thead>
            <tbody>
              {results.map(r => (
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
