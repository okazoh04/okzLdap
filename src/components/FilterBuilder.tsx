import { useState } from "react";
import { useI18n } from "../I18nProvider";
import { buildFilter, type FilterOp, type FilterRow } from "../filter";

interface Props {
  /** 属性名の入力補完（スキーマ由来） */
  attrNames: string[];
  onApply: (filter: string) => void;
}

const OPS: FilterOp[] = ["eq", "contains", "startsWith", "present", "ge", "le", "approx"];

/** 属性・演算子・値の行を並べて、LDAP フィルタを組み立てる */
export default function FilterBuilder({ attrNames, onApply }: Props) {
  const { t } = useI18n();
  const [rows, setRows] = useState<FilterRow[]>([{ attr: "", op: "eq", value: "" }]);
  const [join, setJoin] = useState<"and" | "or">("and");

  const update = (i: number, patch: Partial<FilterRow>) =>
    setRows(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const opLabel: Record<FilterOp, string> = {
    eq: t.filterOpEq,
    contains: t.filterOpContains,
    startsWith: t.filterOpStartsWith,
    present: t.filterOpPresent,
    ge: t.filterOpGe,
    le: t.filterOpLe,
    approx: t.filterOpApprox,
  };

  return (
    <div style={{ padding: "6px 8px", borderBottom: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 4 }}>
      {rows.map((r, i) => (
        <div key={i} style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input
            className="mono"
            list="okzldap-filter-attrs"
            value={r.attr}
            onChange={e => update(i, { attr: e.target.value })}
            placeholder={t.filterAttrPlaceholder}
            style={{ width: 180 }}
          />
          <select value={r.op} onChange={e => update(i, { op: e.target.value as FilterOp })}>
            {OPS.map(op => <option key={op} value={op}>{opLabel[op]}</option>)}
          </select>
          {r.op !== "present" && (
            <input
              className="mono"
              value={r.value}
              onChange={e => update(i, { value: e.target.value })}
              placeholder={t.filterValuePlaceholder}
              style={{ width: 240 }}
            />
          )}
          <button className="tab-close" onClick={() => setRows(rs => rs.filter((_, j) => j !== i))} disabled={rows.length === 1}>×</button>
        </div>
      ))}
      <datalist id="okzldap-filter-attrs">
        {attrNames.map(n => <option key={n} value={n} />)}
      </datalist>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <button onClick={() => setRows(rs => [...rs, { attr: "", op: "eq", value: "" }])}>{t.filterBuilderAdd}</button>
        {rows.length > 1 && (
          <select value={join} onChange={e => setJoin(e.target.value as "and" | "or")}>
            <option value="and">{t.filterBuilderAnd}</option>
            <option value="or">{t.filterBuilderOr}</option>
          </select>
        )}
        <span style={{ flex: 1 }} />
        <button className="primary" onClick={() => { const f = buildFilter(rows, join); if (f) onApply(f); }}>
          {t.filterBuilderApply}
        </button>
      </div>
    </div>
  );
}
