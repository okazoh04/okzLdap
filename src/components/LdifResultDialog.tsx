import { useI18n } from "../I18nProvider";
import Modal from "./Modal";
import type { ImportReport } from "../types";

interface Props {
  report: ImportReport;
  onClose: () => void;
}

/** LDIF 読み込みの結果。失敗したエントリを DN とエラーで一覧する */
export default function LdifResultDialog({ report, onClose }: Props) {
  const { t } = useI18n();
  return (
    <Modal title={t.importResult} onClose={onClose} width={560}>
      {report.failed.length === 0 ? (
        <div>{t.importAllOk}（{report.added} / {report.total}）</div>
      ) : (
        <>
          <div className="muted" style={{ marginBottom: 8 }}>{t.importFailedList}</div>
          <ul style={{ margin: 0, paddingLeft: 18, maxHeight: 320, overflow: "auto" }}>
            {report.failed.map((f, i) => (
              <li key={i} style={{ marginBottom: 6 }}>
                <div style={{ wordBreak: "break-all" }}>{f.dn || t.importRecordError}</div>
                <div className="muted" style={{ fontSize: 12 }}>{f.error}</div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}
