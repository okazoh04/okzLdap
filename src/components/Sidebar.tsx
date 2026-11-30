import { useState, type MouseEvent, type ReactNode } from "react";
import { useI18n } from "../I18nProvider";
import ContextMenu from "./ContextMenu";
import { rdnOf } from "../types";
import { ENV_COLOR, ENV_LABEL_KEY, toEnvironment } from "../policy";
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
  /** base 配下を LDIF に書き出す */
  onExport: (connectionId: string, base: string) => void;
  /** LDIF を読み込んで追加する */
  onImport: (connectionId: string) => void;
}

interface MenuState {
  x: number;
  y: number;
  items: { label: string; danger?: boolean; run: () => void }[];
}

export default function Sidebar(p: SidebarProps) {
  const { t } = useI18n();
  const [menu, setMenu] = useState<MenuState | null>(null);

  const openMenu = (e: MouseEvent, items: MenuState["items"]) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  /** 接続の基点 DN 一覧（設定があればそれだけ、なければ namingContexts） */
  const roots = (c: ConnectionInfo): string[] => (c.baseDn ? [c.baseDn] : (p.contexts[c.id] ?? []));

  /** 接続行のメニュー（右クリックと「…」で共通） */
  const connMenuItems = (c: ConnectionInfo, connected: boolean): MenuState["items"] => [
    connected
      ? { label: t.disconnect, run: () => p.onDisconnect(c) }
      : { label: t.connect, run: () => p.onConnect(c) },
    ...(connected ? [
      ...roots(c).map(root => ({
        label: roots(c).length > 1 ? `${t.exportTree} (${root})` : t.exportTree,
        run: () => p.onExport(c.id, root),
      })),
      { label: t.importLdif, run: () => p.onImport(c.id) },
    ] : []),
    { label: t.editConnection, run: () => p.onEditConnection(c) },
    { label: t.deleteConnection, danger: true, run: () => p.onDeleteConnection(c) },
  ];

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
            { label: t.exportSubtree, run: () => p.onExport(connectionId, dn) },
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
      <div style={{
        display: "flex", alignItems: "center",
        padding: "8px 10px", borderBottom: "1px solid var(--border)",
        background: "var(--bg3)", flexShrink: 0,
      }}>
        <span style={{ color: "var(--accent)", fontWeight: 700, fontSize: 13, flex: 1 }}>{t.connections}</span>
        <button className="primary" onClick={p.onNewConnection} style={{ fontSize: 12, padding: "4px 10px" }}>+ {t.addConnection}</button>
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
                className="conn-row"
                title={`${c.host}:${c.port}`}
                onDoubleClick={() => (connected ? p.onDisconnect(c) : p.onConnect(c))}
                onContextMenu={e => openMenu(e, connMenuItems(c, connected))}
              >
                <span className="conn-dot" style={{ color: connected ? "var(--green)" : "var(--text-muted)" }}>
                  {connected ? "●" : "○"}
                </span>
                <span className="conn-name" style={{ color: connected ? "var(--text)" : "var(--text-muted)" }}>{c.name}</span>
                <span
                  title={t[ENV_LABEL_KEY[toEnvironment(c.environment)]]}
                  style={{
                    fontSize: 10, marginLeft: 4, padding: "0 4px", borderRadius: 3,
                    color: ENV_COLOR[toEnvironment(c.environment)],
                    border: `1px solid ${ENV_COLOR[toEnvironment(c.environment)]}`,
                  }}
                >
                  {t[ENV_LABEL_KEY[toEnvironment(c.environment)]]}
                </span>
                {connected && (
                  <button
                    onClick={() => roots.forEach(dn => p.onReload(c.id, dn))}
                    style={{ fontSize: 13, padding: "3px 7px", background: "none", flexShrink: 0 }}
                    title={t.refreshNode}
                  >↻</button>
                )}
                {connected ? (
                  <button onClick={() => p.onDisconnect(c)} style={{ fontSize: 12, padding: "4px 10px", color: "var(--red)", flexShrink: 0 }}>
                    {t.disconnect}
                  </button>
                ) : (
                  <button className="primary" onClick={() => p.onConnect(c)} style={{ fontSize: 12, padding: "4px 10px", flexShrink: 0 }}>
                    {t.connect}
                  </button>
                )}
                <button
                  onClick={e => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setMenu({ x: rect.right - 150, y: rect.bottom + 2, items: connMenuItems(c, connected) });
                  }}
                  style={{ fontSize: 12, padding: "4px 9px", flexShrink: 0, lineHeight: 1, display: "flex", alignItems: "center" }}
                  title={t.moreActions}
                >
                  ⋯
                </button>
              </div>
              {connected && roots.map(dn => renderNode(c.id, dn, 1))}
            </div>
          );
        })}
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={menu.items.map(it => ({ label: it.label, danger: it.danger, onClick: it.run }))}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
