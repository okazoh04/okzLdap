import { useLayoutEffect, useRef, useState } from "react";

interface Props {
  value: string;
  onChange: (v: string) => void;
  /** 候補（入力値で絞り込んで表示する） */
  options: string[];
  className?: string;
  onFocus?: () => void;
}

const MAX_ITEMS = 50;

/** 入力値で候補を絞る（前方一致を先に、続けて部分一致）。完全一致だけなら出さない */
function filterOptions(value: string, options: string[]): string[] {
  const v = value.toLowerCase();
  const head: string[] = [];
  const mid: string[] = [];
  for (const o of options) {
    const l = o.toLowerCase();
    if (l === v) continue;
    if (l.startsWith(v)) head.push(o);
    else if (v && l.includes(v)) mid.push(o);
  }
  return [...head, ...mid].slice(0, MAX_ITEMS);
}

/**
 * 候補付きの入力欄。WebKitGTK の datalist は入力中に候補を差し替えても追従しないため自前で出す。
 * 一覧はスクロール領域に切られないよう position: fixed で入力欄の直下に置く。
 */
export default function SuggestInput({ value, onChange, options, className, onFocus }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const items = open ? filterOptions(value, options) : [];

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => { if (inputRef.current) setRect(inputRef.current.getBoundingClientRect()); };
    place();
    // スクロール・リサイズで位置がずれるので追従する
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  const pick = (o: string) => {
    onChange(o);
    setActive(0);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open) {
      if (e.key === "ArrowDown") { setOpen(true); e.preventDefault(); }
      return;
    }
    if (items.length === 0) return;
    if (e.key === "ArrowDown") {
      setActive(a => (a + 1) % items.length);
      e.preventDefault();
    } else if (e.key === "ArrowUp") {
      setActive(a => (a - 1 + items.length) % items.length);
      e.preventDefault();
    } else if (e.key === "Enter" || (e.key === "Tab" && value !== "")) {
      pick(items[Math.min(active, items.length - 1)]);
      e.preventDefault();
    } else if (e.key === "Escape") {
      setOpen(false);
      e.preventDefault();
    }
  };

  return (
    <>
      <input
        ref={inputRef}
        className={className}
        value={value}
        onChange={e => { onChange(e.target.value); setOpen(true); setActive(0); }}
        onFocus={() => { setOpen(true); onFocus?.(); }}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        autoComplete="off"
        spellCheck={false}
      />
      {open && rect && items.length > 0 && (
        <ul
          className="suggest-list mono"
          style={{ left: rect.left, top: rect.bottom + 2, minWidth: rect.width }}
          // 選ぶ前に入力欄の blur で閉じないようにする
          onMouseDown={e => e.preventDefault()}
        >
          {items.map((o, i) => (
            <li
              key={o}
              className={i === Math.min(active, items.length - 1) ? "active" : undefined}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(o)}
            >
              {o}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
