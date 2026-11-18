import { useEffect, useRef } from "react";
import { useI18n } from "../I18nProvider";
import type { OpLog } from "../types";

interface Props {
  entries: OpLog[];
  connectionName: (id: string) => string;
  onClear: () => void;
  onClose: () => void;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

/** LDAP 操作の履歴（下部パネル）。末尾にいる間は新着に追従する */
export default function QueryLogPanel({ entries, connectionName, onClear, onClose }: Props) {
  const { t } = useI18n();
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [entries]);

  return (
    <div className="oplog">
      <div className="oplog-head">
        <span style={{ fontWeight: 600 }}>{t.queryLog}</span>
        <span className="muted">({entries.length})</span>
        <span style={{ flex: 1 }} />
        <button onClick={onClear}>{t.clearLog}</button>
        <button className="tab-close" onClick={onClose} title={t.close}>×</button>
      </div>
      <div className="oplog-list" ref={listRef}>
        {entries.length === 0 && <div className="muted" style={{ padding: "4px 10px" }}>{t.logEmpty}</div>}
        {entries.map((e, i) => (
          <div key={`${e.ts}-${i}`} className="oplog-row" title={e.detail}>
            <span className="muted">{formatTime(e.ts)}</span>
            <span>{e.op}</span>
            <span className="ellipsis">
              <span className="muted">{connectionName(e.connectionId)}</span>
              {e.dn && <> {e.dn}</>}
              {e.detail && <span className={e.ok ? "muted" : "ng"}> — {e.detail}</span>}
            </span>
            <span className={`${e.ok ? "ok" : "ng"}`} style={{ textAlign: "right" }}>
              {e.ok ? "OK" : "NG"} {e.durationMs}ms
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
