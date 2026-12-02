"use client"

import { useEffect, useState, useRef } from "react"
import Image from "next/image"
import styles from "./AboutSectionHifi.module.css"

export default function AboutSectionHifi() {
  const [scrollProgress, setScrollProgress] = useState(0)
  const sectionRef = useRef<HTMLElement>(null)
  const maxProgress = useRef(0)

  useEffect(() => {
    // At most one update per frame; quantized so React skips renders when nothing visible changes
    // (progress is clamped to 0..1, so it stops changing above and below the section).
    let frame = 0
    const update = () => {
      frame = 0
      if (!sectionRef.current) return
      const rect = sectionRef.current.getBoundingClientRect()
      const progress = Math.min(Math.max(-rect.top / (rect.height * 0.3), 0), 1)
      setScrollProgress(Math.round(progress * 1000) / 1000)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    window.addEventListener("scroll", schedule, { passive: true })
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("scroll", schedule)
    }
  }, [])

  const illustrationOpacity = Math.min(1, scrollProgress / 0.15)

  const illustrationScale = scrollProgress < 0.33
    ? 1.8
    : Math.max(0.8, 1.8 - ((scrollProgress - 0.33) / 0.33) * 1)

  const illustrationRotate = scrollProgress < 0.33
    ? 0
    : scrollProgress < 0.66
      ? -((scrollProgress - 0.33) / 0.33) * 10
      : -10 - ((scrollProgress - 0.66) / 0.34) * 10

  const phase2Opacity = Math.min(1, Math.max(0, (scrollProgress - 0.3) / 0.2))
  const phase2Y = Math.max(0, 30 * (1 - (scrollProgress - 0.3) / 0.2))

  const phase3Opacity = Math.min(1, Math.max(0, (scrollProgress - 0.65) / 0.2))
  const phase3Y = Math.max(0, 30 * (1 - (scrollProgress - 0.65) / 0.2))

  return (
      <section ref={sectionRef} id="about" className={styles.about}>
        <div className={styles.sticky}>

          <div className={styles.textWrapper}>
            <div
              className={styles.phase2Text}
              style={{
                opacity: phase2Opacity,
                transform: `translateY(${phase2Y}px)`,
              }}
            >
              <h2 className={styles.title}>ITB INSIGHT</h2>
              <p className={styles.description}>
                ITB Insight merupakan sebuah event teknologi yang telah
                diselenggarakan dari tahun 2013 oleh Himpunan Mahasiswa Fisika.
                Teknik (HMFT) ITB. Kini, ITB Insight merupakan event teknologi terbesar di ITB
                yang terdiri dari beberapa rangkaian acara seperti pameran,
                seminar, dan kompetisi.
              </p>
            </div>

            <div
              className={styles.phase3Text}
              style={{
                opacity: phase3Opacity,
                transform: `translateY(${phase3Y}px)`,
              }}
            >
              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>THANK YOU FOR COMING!</span>
                <div className={styles.infoValue}>
                  <img src="/images/icons/calendar-icon.svg" alt="" className={styles.calendarIcon} />
                  <span>28 November 2026</span>
                </div>
              </div>

              <div className={styles.infoItem}>
                <span className={styles.infoLabel}>TOTAL COMPETITION PRIZEPOOL</span>
                <div className={styles.infoValue}>
                  <span>Rp30.000.000+</span>
                </div>
              </div>
            </div>
          </div>

          <div className={styles.illustrationWrapper}>
            <Image
              src="/images/about-illustration.webp"
              alt="ITB Insight Illustration"
              width={2080}
              height={2948}
              sizes="700px"
              className={styles.illustration}
              style={{
                opacity: illustrationOpacity,
                transform: `scale(${illustrationScale}) rotate(${illustrationRotate}deg)`,
              }}
              priority
            />
          </div>

        </div>
      </section>
    )
}