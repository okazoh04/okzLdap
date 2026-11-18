import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import Modal from "./Modal";
import { useI18n } from "../I18nProvider";

export default function About({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const [version, setVersion] = useState("");
  useEffect(() => {
    getVersion().then(setVersion).catch(() => setVersion(""));
  }, []);
  return (
    <Modal title={`${t.appName} ${version ? `v${version}` : ""}`} onClose={onClose} width={420}
      footer={<button className="primary" onClick={onClose}>{t.ok}</button>}>
      <div>{t.aboutDescription}</div>
      <div className="hint">{t.aboutDeveloper}</div>
    </Modal>
  );
}
