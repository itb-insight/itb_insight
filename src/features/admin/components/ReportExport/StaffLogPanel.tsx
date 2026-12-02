import PanelHifi from "@/features/admin-hifi/PanelHifi"

import ReportExport from "./ReportExport"
import styles from "./ReportExport.module.css"

const FORMATS = [
  { value: "pdf", label: "PDF analisis" },
  { value: "csv", label: "CSV log lengkap" },
  { value: "summary", label: "CSV ringkasan" },
]

/**
 * Downloads of everything logged about staff work on D-Day (GET /api/admin/staff-log). Admins
 * only: render it only for them; the API checks again and audit-logs every download.
 */
export default function StaffLogPanel() {
  return (
    <PanelHifi
      title="Log aktivitas staff"
      subtitle="D-Day, 28 November: siapa bertugas di mana dan kapan, point booth, klaim hadiah, penugasan booth, ganti role, dan jejak audit"
      action={<ReportExport endpoint="/api/admin/staff-log" formats={FORMATS} label="Unduh log aktivitas staff" />}
    >
      <p className={styles.note}>
        Berisi nama staff dan visitor (tanpa email, nomor HP atau IP), jadi hanya untuk admin dan setiap unduhan dicatat di
        audit log. CSV log berisi satu baris per kejadian, dengan nama di samping ID.
      </p>
    </PanelHifi>
  )
}
