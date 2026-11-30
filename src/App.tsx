import { useCallback, useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import Sidebar, { nodeKey } from "./components/Sidebar";
import EntryView from "./components/EntryView";
import SearchView from "./components/SearchView";
import ConnectionForm from "./components/ConnectionForm";
import NewEntryDialog from "./components/NewEntryDialog";
import LdifResultDialog from "./components/LdifResultDialog";
import PolicySettings from "./components/PolicySettings";
import { usePolicy } from "./PolicyProvider";
import { ENV_COLOR, toEnvironment, type EnvironmentTier } from "./policy";
import QueryLogPanel from "./components/QueryLogPanel";
import TitleBar, { ResizeHandles } from "./components/TitleBar";
import About from "./components/About";
import { useI18n } from "./I18nProvider";
import { LOCALES, tpl, type Locale } from "./i18n";
import { localizeError } from "./errors";
import { compareRdn } from "./sort";
import type { Messages } from "./locales/ja";
import { parentOf, rdnOf, type ConnectionInfo, type EntrySummary, type OpLog, type Scope, type Tab, ExportResult, ImportReport } from "./types";

const LOG_KEY = "okzldap-oplog";
const MAX_LOG = 500;

function errText(t: Messages, e: unknown): string {
  return localizeError(t, e);
}

/** 接続 ID を含むキーを持つ要素を取り除く（接続の切断・削除時の掃除用） */
function dropConn<V>(rec: Record<string, V>, connectionId: string): Record<string, V> {
  const prefix = `${connectionId}\u0000`;
  return Object.fromEntries(Object.entries(rec).filter(([k]) => !k.startsWith(prefix)));
}

export default function App() {
  const { t, locale, setLocale } = useI18n();
  const [connections, setConnections] = useState<ConnectionInfo[]>([]);
  const [connectedIds, setConnectedIds] = useState<string[]>([]);
  const [contexts, setContexts] = useState<Record<string, string[]>>({});
  const [kids, setKids] = useState<Record<string, EntrySummary[] | undefined>>({});
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState<Set<string>>(new Set());
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [logs, setLogs] = useState<OpLog[]>([]);
  const [showLog, setShowLog] = useState<boolean>(() => {
    try { return localStorage.getItem(LOG_KEY) === "1"; } catch { return false; }
  });
  const [status, setStatus] = useState<{ text: string; ok: boolean } | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(270);
  const [form, setForm] = useState<{ target: ConnectionInfo | null } | null>(null);
  const [newEntry, setNewEntry] = useState<{ connectionId: string; parentDn: string } | null>(null);
  const [showAbout, setShowAbout] = useState(false);
  const [showPolicy, setShowPolicy] = useState(false);
  const { guard } = usePolicy();
  /** 接続 ID の環境種別（未知の接続は development 扱い） */
  const envOf = (connectionId: string): EnvironmentTier =>
    toEnvironment(connections.find(c => c.id === connectionId)?.environment);
  const [ldifReport, setLdifReport] = useState<ImportReport | null>(null);
  const [seq, setSeq] = useState(0);

  const flash = useCallback((text: string, ok: boolean) => setStatus({ text, ok }), []);

  const loadConnections = useCallback(async () => {
    try {
      const [list, ids] = await Promise.all([
        invoke<ConnectionInfo[]>("list_connections"),
        invoke<string[]>("connected_ids"),
      ]);
      setConnections(list);
      setConnectedIds(ids);
    } catch (e) {
      flash(errText(t, e), false);
    }
  }, [flash]);

  useEffect(() => { loadConnections(); }, [loadConnections]);

  // バックエンドの操作ログを受け取る（StrictMode の二重実行でも購読を解除できるようにする）
  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    listen<OpLog>("ldap-log", e => setLogs(prev => [...prev.slice(-(MAX_LOG - 1)), e.payload]))
      .then(f => { if (cancelled) f(); else unlisten = f; });
    return () => { cancelled = true; unlisten?.(); };
  }, []);

  const toggleLog = () => {
    setShowLog(v => {
      const next = !v;
      try { localStorage.setItem(LOG_KEY, next ? "1" : "0"); } catch { /* 保存できなくても表示は切り替える */ }
      return next;
    });
  };

  // ---------- ツリー ----------

  const setFlag = (set: Set<string>, k: string, on: boolean): Set<string> => {
    const n = new Set(set);
    if (on) n.add(k); else n.delete(k);
    return n;
  };

  const loadChildren = useCallback(async (connectionId: string, dn: string) => {
    const k = nodeKey(connectionId, dn);
    setLoading(s => setFlag(s, k, true));
    try {
      const list = await invoke<EntrySummary[]>("list_children", { connectionId, dn });
      // サーバーの返す順は保証されないので、名前順に揃えて保持する
      setKids(prev => ({ ...prev, [k]: [...list].sort((a, b) => compareRdn(a.dn, b.dn)) }));
    } catch (e) {
      flash(errText(t, e), false);
    } finally {
      setLoading(s => setFlag(s, k, false));
    }
  }, [flash]);

  const toggle = (connectionId: string, dn: string) => {
    const k = nodeKey(connectionId, dn);
    const willOpen = !open.has(k);
    setOpen(s => setFlag(s, k, willOpen));
    if (willOpen && kids[k] === undefined) loadChildren(connectionId, dn);
  };

  /** 子一覧を取り直し、そのノードを開いた状態にする */
  const reloadNode = (connectionId: string, dn: string) => {
    if (dn === "") return;
    setOpen(s => setFlag(s, nodeKey(connectionId, dn), true));
    loadChildren(connectionId, dn);
  };

  /** 変更された DN の親を取り直す（親が無い基点はそのまま） */
  const reloadParentOf = (connectionId: string, dn: string) => {
    const parent = parentOf(dn);
    if (parent !== "") reloadNode(connectionId, parent);
  };

  // ---------- LDIF ----------

  /** base 配下を LDIF に書き出す（保存先はダイアログで選ぶ） */
  const exportLdif = async (connectionId: string, base: string) => {
    try {
      const res = await invoke<ExportResult | null>("export_ldif", { connectionId, baseDn: base });
      if (res) flash(tpl(t.exportDone, { count: res.count, path: res.path }), true);
    } catch (e) {
      flash(errText(t, e), false);
    }
  };

  /** LDIF を読み込み、1 エントリずつ追加する。開いている子一覧は取り直す */
  const importLdif = async (connectionId: string) => {
    if (!(await guard(envOf(connectionId), "importLdif"))) return;
    try {
      const rep = await invoke<ImportReport | null>("import_ldif", { connectionId });
      if (!rep) return;
      flash(tpl(t.importDone, { total: rep.total, added: rep.added, failed: rep.failed.length }), rep.failed.length === 0);
      setLdifReport(rep);
      const prefix = `${connectionId}\u0000`;
      Object.keys(kids)
        .filter(k => k.startsWith(prefix) && open.has(k))
        .forEach(k => loadChildren(connectionId, k.slice(prefix.length)));
    } catch (e) {
      flash(errText(t, e), false);
    }
  };

  // ---------- 接続 ----------

  const connect = async (c: ConnectionInfo) => {
    try {
      const ctx = await invoke<string[]>("connect", { id: c.id });
      setContexts(prev => ({ ...prev, [c.id]: ctx }));
      setConnectedIds(prev => [...prev.filter(x => x !== c.id), c.id]);
      flash(tpl(t.connected, { count: c.baseDn ? 1 : ctx.length }), true);
    } catch (e) {
      flash(`${t.connectFailed}: ${errText(t, e)}`, false);
    }
  };

  /** 接続に関係する表示状態（ツリー・タブ）を消す */
  const forgetConnection = (connectionId: string) => {
    setContexts(prev => dropConn(prev, connectionId));
    setKids(prev => dropConn(prev, connectionId));
    setOpen(prev => new Set([...prev].filter(k => !k.startsWith(`${connectionId}\u0000`))));
    setLoading(prev => new Set([...prev].filter(k => !k.startsWith(`${connectionId}\u0000`))));
    setConnectedIds(prev => prev.filter(x => x !== connectionId));
    const remaining = tabs.filter(tab => tab.connectionId !== connectionId);
    if (remaining.length !== tabs.length) {
      setTabs(remaining);
      if (activeKey && !remaining.some(tab => tab.key === activeKey)) {
        setActiveKey(remaining[remaining.length - 1]?.key ?? null);
      }
    }
  };

  const disconnect = async (c: ConnectionInfo) => {
    try {
      await invoke("disconnect", { id: c.id });
      forgetConnection(c.id);
      flash(t.disconnected, true);
    } catch (e) {
      flash(errText(t, e), false);
    }
  };

  const deleteConnection = async (c: ConnectionInfo) => {
    if (!window.confirm(tpl(t.confirmDeleteConnection, { name: c.name }))) return;
    try {
      await invoke("delete_connection", { id: c.id });
      setConnections(prev => prev.filter(x => x.id !== c.id));
      forgetConnection(c.id);
      flash(t.connectionDeleted, true);
    } catch (e) {
      flash(errText(t, e), false);
    }
  };

  const onConnectionSaved = (saved: ConnectionInfo) => {
    setConnections(prev => {
      const exists = prev.some(x => x.id === saved.id);
      return exists ? prev.map(x => (x.id === saved.id ? saved : x)) : [...prev, saved];
    });
    setForm(null);
    flash(t.saved, true);
  };

  // ---------- タブ ----------

  const entryKey = (connectionId: string, dn: string) => `entry\u0000${connectionId}\u0000${dn}`;

  const openEntry = (connectionId: string, dn: string) => {
    const key = entryKey(connectionId, dn);
    setTabs(prev => (prev.some(x => x.key === key) ? prev : [...prev, { kind: "entry", key, connectionId, dn }]));
    setActiveKey(key);
  };

  const openSearch = (connectionId: string, base: string, filter = "(objectClass=*)") => {
    const key = `search\u0000${seq}`;
    setSeq(n => n + 1);
    setTabs(prev => [...prev, { kind: "search", key, connectionId, base, scope: "sub" as Scope, filter }]);
    setActiveKey(key);
  };

  /** Ctrl+F: 検索バー（検索タブ）を開く。アクティブなエントリの下、なければ接続の基点から探す */
  const openSearchHere = () => {
    const connectionId = activeTab?.connectionId ?? connectedIds[0];
    if (!connectionId) {
      flash(t.quickSearchNoConnection, false);
      return;
    }
    const conn = connections.find(c => c.id === connectionId);
    const root = conn?.baseDn || contexts[connectionId]?.[0] || "";
    openSearch(connectionId, activeTab?.kind === "entry" ? activeTab.dn : root);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        openSearchHere();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const closeTab = (key: string) => {
    const idx = tabs.findIndex(x => x.key === key);
    const next = tabs.filter(x => x.key !== key);
    setTabs(next);
    if (activeKey === key) setActiveKey(next[Math.min(idx, next.length - 1)]?.key ?? null);
  };

  const activeTab = tabs.find(x => x.key === activeKey) ?? null;
  const connName = (id: string) => connections.find(c => c.id === id)?.name ?? "";
  const basesOf = (id: string): string[] => {
    const c = connections.find(x => x.id === id);
    if (c?.baseDn) return [c.baseDn];
    return contexts[id] ?? [];
  };

  const startSidebarResize = (e: ReactMouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    const move = (ev: MouseEvent) => setSidebarWidth(Math.max(200, Math.min(520, startW + ev.clientX - startX)));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  const crumb = activeTab?.kind === "entry" ? (
    <>
      <span data-tauri-drag-region style={{ color: "var(--green)" }}>{connName(activeTab.connectionId)}</span>
      <span data-tauri-drag-region className="titlebar-sep">▸</span>
      <span data-tauri-drag-region title={activeTab.dn}>{rdnOf(activeTab.dn)}</span>
    </>
  ) : null;

  const renderTab = (tab: Tab) => {
    const visible = tab.key === activeKey;
    const style = { position: "absolute" as const, inset: 0, display: visible ? "flex" : "none", flexDirection: "column" as const };
    if (tab.kind === "entry") {
      return (
        <div key={tab.key} style={style}>
          <EntryView
            connectionId={tab.connectionId}
            environment={envOf(tab.connectionId)}
            dn={tab.dn}
            onStatus={flash}
            onChanged={d => reloadParentOf(tab.connectionId, d)}
            onDeleted={d => { closeTab(tab.key); reloadParentOf(tab.connectionId, d); }}
          />
        </div>
      );
    }
    return (
      <div key={tab.key} style={style}>
        <SearchView
          connectionId={tab.connectionId}
          initialBase={tab.base}
          initialScope={tab.scope}
          initialFilter={tab.filter}
          bases={basesOf(tab.connectionId)}
          onOpenEntry={dn => openEntry(tab.connectionId, dn)}
          onStatus={flash}
        />
      </div>
    );
  };

  const tabLabel = (tab: Tab) =>
    tab.kind === "entry" ? rdnOf(tab.dn) : `${t.searchTitle}: ${tab.base ? rdnOf(tab.base) : "-"}`;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", overflow: "hidden" }}>
      <ResizeHandles />
      <TitleBar onOpenAbout={() => setShowAbout(true)} onOpenPolicy={() => setShowPolicy(true)} breadcrumb={crumb} />

      <div style={{ flex: 1, display: "flex", overflow: "hidden", minHeight: 0 }}>
        <div style={{
          width: sidebarWidth, borderRight: "1px solid var(--border)", background: "var(--bg2)",
          flexShrink: 0, display: "flex", flexDirection: "column", overflow: "hidden",
        }}>
          <Sidebar
            connections={connections}
            connectedIds={connectedIds}
            contexts={contexts}
            kids={kids}
            open={open}
            loading={loading}
            selectedKey={activeTab?.kind === "entry" ? nodeKey(activeTab.connectionId, activeTab.dn) : null}
            onNewConnection={() => setForm({ target: null })}
            onEditConnection={c => setForm({ target: c })}
            onDeleteConnection={deleteConnection}
            onConnect={connect}
            onDisconnect={disconnect}
            onToggle={toggle}
            onOpen={openEntry}
            onNewEntry={(connectionId, parentDn) => setNewEntry({ connectionId, parentDn })}
            onSearch={openSearch}
            onReload={reloadNode}
            onExport={exportLdif}
            onImport={importLdif}
          />
        </div>

        {/* サイドバー幅のリサイズハンドル */}
        <div
          onMouseDown={startSidebarResize}
          style={{ width: 5, marginLeft: -2.5, marginRight: -2.5, cursor: "col-resize", flexShrink: 0, zIndex: 1, position: "relative" }}
        />

        {/* アクティブなタブの接続の環境色を、タブ帯の上に帯で出す（okzMongo と同じ） */}
        <div style={{
          flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", minWidth: 0,
          borderTop: `4px solid ${activeTab ? ENV_COLOR[envOf(activeTab.connectionId)] : "transparent"}`,
        }}>
          {tabs.length > 0 && (
            <div className="tabs">
              {tabs.map(tab => (
                <div
                  key={tab.key}
                  className={`tab${tab.key === activeKey ? " active" : ""}`}
                  title={tab.kind === "entry" ? tab.dn : tabLabel(tab)}
                  onClick={() => setActiveKey(tab.key)}
                >
                  <span className="ellipsis">{tabLabel(tab)}</span>
                  <button
                    className="tab-close"
                    title={t.tabClose}
                    onClick={e => { e.stopPropagation(); closeTab(tab.key); }}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          <div style={{ flex: 1, position: "relative", minHeight: 0 }}>
            {tabs.length === 0 && (
              <div className="muted" style={{ padding: 20 }}>{t.selectConnection}</div>
            )}
            {tabs.map(renderTab)}
          </div>

          {showLog && (
            <QueryLogPanel
              entries={logs}
              connectionName={connName}
              onClear={() => setLogs([])}
              onClose={toggleLog}
            />
          )}
        </div>
      </div>

      <div className="statusbar">
        <span
          className="ellipsis"
          style={{ color: status ? (status.ok ? "var(--green)" : "var(--red)") : undefined }}
        >
          {status?.text ?? t.ready}
        </span>
        <span style={{ flex: 1 }} />
        <span className="muted">{connectedIds.length} / {connections.length}</span>
        <button onClick={toggleLog} style={{ minHeight: 18, padding: "0 8px", fontSize: 11 }}>{t.queryLog}</button>
        <span>
          {t.statusLanguage}:{" "}
          <select value={locale} onChange={e => setLocale(e.target.value as Locale)}>
            {(Object.keys(LOCALES) as Locale[]).map(k => (
              <option key={k} value={k}>{LOCALES[k].label}</option>
            ))}
          </select>
        </span>
      </div>

      {form && (
        <ConnectionForm
          initial={form.target}
          onSaved={onConnectionSaved}
          onClose={() => setForm(null)}
        />
      )}
      {newEntry && (
        <NewEntryDialog
          connectionId={newEntry.connectionId}
          environment={envOf(newEntry.connectionId)}
          parentDn={newEntry.parentDn}
          onClose={() => setNewEntry(null)}
          onCreated={dn => {
            const { connectionId, parentDn } = newEntry;
            setNewEntry(null);
            reloadNode(connectionId, parentDn);
            openEntry(connectionId, dn);
            flash(tpl(t.created, { dn }), true);
          }}
        />
      )}
      {ldifReport && <LdifResultDialog report={ldifReport} onClose={() => setLdifReport(null)} />}
      {showPolicy && <PolicySettings onClose={() => setShowPolicy(false)} />}
      {showAbout && <About onClose={() => setShowAbout(false)} />}
    </div>
  );
}
