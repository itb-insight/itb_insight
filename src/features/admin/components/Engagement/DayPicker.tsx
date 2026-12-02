"use client"

import { usePathname, useRouter } from "next/navigation"
import { useTransition } from "react"

import styles from "@/features/admin/components/Insights/Insights.module.css"

interface DayPickerProps {
  /** Days with on-site activity, newest first: value "YYYY-MM-DD", label for people. */
  days: Array<{ value: string; label: string }>
  value: string
}

/** Which event day /admin/engagement shows. The choice lives in the URL (?day=) so a view can be shared. */
export default function DayPicker({ days, value }: DayPickerProps) {
  const router = useRouter()
  const pathname = usePathname()
  const [pending, startTransition] = useTransition()

  if (days.length < 2) return null

  return (
    <div className={styles.pickers} aria-busy={pending}>
      <label className={styles.picker}>
        <span className={styles.srOnly}>Hari acara</span>
        <select
          value={value}
          disabled={pending}
          onChange={(e) => startTransition(() => router.push(`${pathname}?day=${encodeURIComponent(e.target.value)}`, { scroll: false }))}
        >
          {days.map((day) => (
            <option key={day.value} value={day.value}>
              {day.label}
            </option>
          ))}
        </select>
      </label>
    </div>
  )
}
