import { useEffect, type ReactNode } from "react";
import { useI18n } from "../I18nProvider";

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** フッター（ボタン類） */
  footer?: ReactNode;
  width?: number;
}

/** 共通のダイアログ枠。背景クリック・Esc で閉じる */
export default function Modal({ title, onClose, children, footer, width }: Props) {
  const { t } = useI18n();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" style={width ? { width } : undefined} role="dialog" aria-modal="true">
        <div className="modal-head">
          <span style={{ flex: 1 }}>{title}</span>
          <button onClick={onClose} style={{ fontSize: 14, padding: "4px 10px" }} title={t.close} aria-label={t.close}>✕</button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}
