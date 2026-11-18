import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { useI18n } from "../I18nProvider";
import { rdnOf } from "../types";
import type { ConnectionInfo, EntrySummary } from "../types";

/** ツリーの 1 ノードを一意に表す鍵（接続 ID と DN） */
export const nodeKey = (connectionId: string, dn: string) => `${connectionId}\u0000${dn}`;

export interface SidebarProps {
  connections: ConnectionInfo[];
  connectedIds: string[];
  /** 接続ごとの基点 DN（namingContexts） */
  contexts: Record<string, string[]>;
  /** nodeKey -> 直下のエントリ（未取得は undefined） */
  kids: Record<string, EntrySummary[] | undefined>;
  /** 展開中のノード */
  open: Set<string>;
  /** 読み込み中のノード */
  loading: Set<string>;
  /** 中央で開いているエントリの nodeKey */
  selectedKey: string | null;
  onNewConnection: () => void;
  onEditConnection: (c: ConnectionInfo) => void;
  onDeleteConnection: (c: ConnectionInfo) => void;
  onConnect: (c: ConnectionInfo) => void;
  onDisconnect: (c: ConnectionInfo) => void;
  onToggle: (connectionId: string, dn: string) => void;
  onOpen: (connectionId: string, dn: string) => void;
  onNewEntry: (connectionId: string, parentDn: string) => void;
  onSearch: (connectionId: string, base: string) => void;
  onReload: (connectionId: string, dn: string) => void;
}

interface MenuState {
  x: number;
  y: number;
  items: { label: string; danger?: boolean; run: () => void }[];
}

export default function Sidebar(p: SidebarProps) {
  const { t } = useI18n();
  const [menu, setMenu] = useState<MenuState | null>(null);

  // メニューは外側クリック・Esc・スクロールで閉じる
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
    };
  }, [menu]);

  const openMenu = (e: MouseEvent, items: MenuState["items"]) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  /** 1 ノード分の行と、展開中なら子の行（再帰） */
  const renderNode = (connectionId: string, dn: string, depth: number, hasChildren?: boolean | null): ReactNode => {
    const key = nodeKey(connectionId, dn);
    const isOpen = p.open.has(key);
    const children = p.kids[key];
    const isLoading = p.loading.has(key);
    // hasSubordinates で子なしと分かっている行は矢印を出さない（不明なら展開を許す）
    const canExpand = hasChildren !== false;

    return (
      <div key={key}>
        <div
          className={`tree-row${p.selectedKey === key ? " active" : ""}`}
          style={{ paddingLeft: 6 + depth * 14 }}
          title={dn}
          onClick={() => p.onOpen(connectionId, dn)}
          onDoubleClick={() => canExpand && p.onToggle(connectionId, dn)}
          onContextMenu={e => openMenu(e, [
            { label: t.openEntry, run: () => p.onOpen(connectionId, dn) },
            { label: t.newEntry, run: () => p.onNewEntry(connectionId, dn) },
            { label: t.searchHere, run: () => p.onSearch(connectionId, dn) },
            { label: t.refreshNode, run: () => p.onReload(connectionId, dn) },
          ])}
        >
          {canExpand ? (
            <button
              className="tree-arrow btn"
              onClick={e => { e.stopPropagation(); p.onToggle(connectionId, dn); }}
              aria-label={isOpen ? t.collapse : t.refreshNode}
            >
              {isOpen ? "▾" : "▸"}
            </button>
          ) : (
            <span className="tree-arrow" />
          )}
          <span className="tree-label" style={{ color: depth === 1 ? "var(--yellow)" : undefined }}>
            {rdnOf(dn)}
          </span>
        </div>
        {isOpen && (
          isLoading && !children ? (
            <div className="tree-row muted" style={{ paddingLeft: 6 + (depth + 1) * 14 }}>{t.loading}</div>
          ) : children && children.length === 0 ? (
            <div className="tree-row muted" style={{ paddingLeft: 6 + (depth + 1) * 14 }}>{t.noChildren}</div>
          ) : (
            children?.map(c => renderNode(connectionId, c.dn, depth + 1, c.hasChildren))
          )
        )}
      </div>
    );
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div className="toolbar">
        <span style={{ fontWeight: 600 }}>{t.connections}</span>
        <span style={{ flex: 1 }} />
        <button onClick={p.onNewConnection}>{t.newConnection}</button>
      </div>

      <div style={{ flex: 1, overflowY: "auto", padding: "4px 4px 8px" }}>
        {p.connections.length === 0 && (
          <div style={{ padding: 12 }}>
            <div className="muted">{t.noConnections}</div>
            <div className="hint" style={{ marginTop: 4 }}>{t.noConnectionsHint}</div>
          </div>
        )}

        {p.connections.map(c => {
          const connected = p.connectedIds.includes(c.id);
          const roots = c.baseDn ? [c.baseDn] : (p.contexts[c.id] ?? []);
          return (
            <div key={c.id} style={{ marginBottom: 2 }}>
              <div
                className="tree-row"
                style={{ paddingLeft: 6, height: 24, fontWeight: 600 }}
                title={`${c.host}:${c.port}`}
                onDoubleClick={() => (connected ? p.onDisconnect(c) : p.onConnect(c))}
                onContextMenu={e => openMenu(e, [
                  connected
                    ? { label: t.disconnect, run: () => p.onDisconnect(c) }
                    : { label: t.connect, run: () => p.onConnect(c) },
                  { label: t.editConnection, run: () => p.onEditConnection(c) },
                  { label: t.deleteConnection, danger: true, run: () => p.onDeleteConnection(c) },
                ])}
              >
                <button
                  className="tree-arrow btn"
                  onClick={e => { e.stopPropagation(); connected ? p.onDisconnect(c) : p.onConnect(c); }}
                  title={connected ? t.disconnect : t.connect}
                  style={{ width: 14 }}
                >
                  {connected ? "●" : "○"}
                </button>
                <span className="tree-label" style={{ color: connected ? "var(--green)" : "var(--text)" }}>{c.name}</span>
                <span className="hint ellipsis" style={{ marginLeft: "auto", maxWidth: 110 }}>{c.host}</span>
              </div>
              {connected && roots.map(dn => renderNode(c.id, dn, 1))}
            </div>
          );
        })}
      </div>

      {menu && (
        <div className="ctx-menu" style={{ left: menu.x, top: menu.y }} onMouseDown={e => e.stopPropagation()}>
          {menu.items.map(it => (
            <button
              key={it.label}
              className={it.danger ? "danger" : undefined}
              onClick={() => { setMenu(null); it.run(); }}
            >
              {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
