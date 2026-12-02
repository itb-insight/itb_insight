"use client"

import { Download } from "lucide-react"
import { useState } from "react"

import type { ReportFormat, ReportSlug } from "@/features/admin/reports/types"

import styles from "./ReportExport.module.css"

interface ReportExportProps {
  /** A report from /api/admin/reports, or a whole other admin download endpoint (`endpoint`). */
  report?: ReportSlug
  endpoint?: string
  /** Buttons and the `format` each requests; default PDF and CSV. */
  formats?: Array<{ value: string; label: string }>
  /** Names the button group for screen readers. */
  label?: string
  /** The page's own filters (e.g. day, sponsor, booth), so the file matches what is on screen. */
  params?: Record<string, string | null | undefined>
}

const DEFAULT_FORMATS: Array<{ value: ReportFormat; label: string }> = [
  { value: "pdf", label: "PDF" },
  { value: "csv", label: "CSV" },
]

/** "attachment; filename="x.pdf"" -> "x.pdf". */
function filenameOf(disposition: string | null, fallback: string): string {
  const match = disposition ? /filename="([^"]+)"/.exec(disposition) : null
  return match?.[1] ?? fallback
}

/**
 * "Unduh PDF / CSV" for an admin analytics page (GET /api/admin/reports/<report>). Only rendered
 * for admins; the API checks the role again. Fetching instead of a plain link lets the button show
 * that the file is being built and say why when it fails, instead of downloading an error.
 */
export default function ReportExport({
  report,
  endpoint,
  formats = DEFAULT_FORMATS,
  label = "Unduh laporan halaman ini",
  params = {},
}: ReportExportProps) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const download = async (format: string) => {
    if (busy) return
    setBusy(format)
    setError(null)
    try {
      const query = new URLSearchParams({ format })
      for (const [key, value] of Object.entries(params)) if (value) query.set(key, value)
      const response = await fetch(`${endpoint ?? `/api/admin/reports/${report}`}?${query.toString()}`, { credentials: "same-origin" })
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
        throw new Error(body?.error?.message ?? `Gagal (${response.status})`)
      }
      const blob = await response.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement("a")
      link.href = url
      link.download = filenameOf(response.headers.get("content-disposition"), `itb-insight-${report ?? "export"}.${format === "pdf" ? "pdf" : "csv"}`)
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Gagal mengunduh laporan")
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.group} role="group" aria-label={label}>
        {formats.map(({ value: format, label: text }) => (
          <button
            key={format}
            type="button"
            className={styles.button}
            onClick={() => download(format)}
            disabled={busy !== null}
            aria-busy={busy === format}
          >
            <Download className={styles.icon} aria-hidden />
            {busy === format ? "Menyiapkan…" : text}
          </button>
        ))}
      </div>
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}
