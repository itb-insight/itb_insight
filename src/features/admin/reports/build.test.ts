import { beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  DDayDto,
  EngagementOverviewDto,
  FeedbackInsightsDto,
  RegistrationsDto,
} from '@/features/admin/data/types'

const state = vi.hoisted(() => ({
  registrations: null as RegistrationsDto | null,
  feedback: null as FeedbackInsightsDto | null,
  dday: null as DDayDto | null,
  overview: null as EngagementOverviewDto | null,
  sponsorAsked: [] as string[],
  allBooths: null as unknown,
  boothAsked: [] as string[],
}))

vi.mock('@/features/admin/data/adapters', async () => {
  const web = await import('@/features/admin/data/web')
  return {
    dataSource: () => 'live',
    defaultRange: () => ({ from: '2026-11-25T00:00:00Z', to: '2026-12-02T00:00:00Z' }),
    getRegistrations: async () => state.registrations,
    getFeedbackInsights: async () => state.feedback,
    getDDay: async () => state.dday,
    getEngagementOverview: async () => state.overview,
    getSponsorWeb: async (id: string) => {
      state.sponsorAsked.push(id)
      return id === 'pertamina'
        ? { impressions: 100, clicks: 7, site_pageviews: 900, daily: [{ day: '2026-12-01', impressions: 100, clicks: 7 }] }
        : null
    },
    getAllBoothInsights: async () => state.allBooths,
    getBoothInsights: async (id: string) => {
      state.boothAsked.push(id)
      return null
    },
    sponsorOptions: () => [
      { id: 'telkom', name: 'Telkom' },
      { id: 'pertamina', name: 'Pertamina' },
    ],
    parseDay: (value: string | null) => value,
    SPONSOR_DAYS: 14,
    TRAFFIC_SOURCES: web.TRAFFIC_SOURCES,
    WEB_JOURNEY_DAYS: 30,
    WEB_SUMMARY_DAYS: 30,
  }
})
vi.mock('@/features/admin/data/web', () => ({ TRAFFIC_SOURCES: [{ key: 'direct', label: 'Direct link' }] }))

const { buildReport, reportFilename } = await import('./build')
const { renderCsv } = await import('./render-csv')
const { renderPdf } = await import('./render-pdf')

const NOW = new Date('2026-12-02T07:00:00Z')

beforeEach(() => {
  state.sponsorAsked = []
  state.boothAsked = []
  state.registrations = {
    rows: [
      { id: 'OE-ABC123', competition: 'oe', competition_label: 'Olimpiade Engineering', name: 'Tim Rahasia', members: ['Budi Santoso', 'Siti'], status: 'registered', registered_at: '2026-10-01T03:00:00Z' },
      { id: 'OE-XYZ789', competition: 'oe', competition_label: 'Olimpiade Engineering', name: 'Tim Lain', members: ['Andi'], status: 'awaiting_payment', registered_at: '2026-10-02T03:00:00Z' },
    ],
    competitions: [{ value: 'oe', label: 'Olimpiade Engineering' }],
    counts: { registered: 1, awaiting_payment: 1, withdrawn: 0, expired: 0 },
  }
  state.feedback = {
    average: 4.5,
    total: 1,
    by_category: { booth: 1, event: 0, competition: 0 },
    responded_attendees: 1,
    checked_in: 10,
    ratings: [{ label: 'Booth Robot', category: 'booth', value: 4.5, n: 1 }],
    rows: [{ id: 'abc123', category: 'booth', subject: 'Booth Robot', stars: 5, comment: 'Seru banget, hubungi saya di 0812-3456', name: 'Rina Kusuma', created_at: '2026-11-28T08:00:00Z' }],
  }
})

describe('privacy', () => {
  it('the User report counts registrations without team or member names', async () => {
    const report = await buildReport('registrations', new URLSearchParams(), NOW)
    const csv = renderCsv(report)
    for (const secret of ['Tim Rahasia', 'Budi Santoso', 'Siti', 'Andi', 'OE-ABC123']) expect(csv).not.toContain(secret)
    expect(csv).toContain('"Olimpiade Engineering","1","1","0","0","2"')
  })

  it('the Feedback report keeps ratings, not comments or names', async () => {
    const csv = renderCsv(await buildReport('feedback', new URLSearchParams(), NOW))
    expect(csv).not.toContain('Rina Kusuma')
    expect(csv).not.toContain('0812-3456')
    expect(csv).toContain('"Booth Robot","booth","4.5","1"')
  })

  it('the D-Day report adds staff up per location, without names', async () => {
    state.dday = {
      generated_at: NOW.toISOString(),
      since: '2026-12-01T17:00:00Z',
      after_close: false,
      data: {
        live: { in_area_now: 0, accounts: 0, represented: 0, oldest_at: null, newest_at: null, left: 0, timed_out: 0, tracked_now: 0 },
        summary: { check_ins: 2, skipped_gate: 0, booth_scans: 3, points_given: 30, booths_active: 1, booth_visits: 3 },
        funnel: { visitors: 2, scanned_1: 2, scanned_5: 0, reached_target: 0, claimed: 0 },
        medians: { checkin_to_first_scan_s: 300, between_scans_s: null },
        gates: [{ slot: '2026-12-02T01:00:00Z', gate: 'gate_a', count: 2 }],
        booths: [{ id: 'b1', name: 'Robot', lng: null, lat: null, scans: 3, points: 30, windows: { '30m': 0, '1h': 1, '2h': 3, '5h': 3, '12h': 3 } }],
        staff: [
          { kind: 'booth', location: 'b1', user_id: 's1', name: 'Staf Satu', role_a: 'staff', role_b: 'booth', scans: 2, points: 20, last_at: null },
          { kind: 'booth', location: 'b1', user_id: 's2', name: 'Staf Dua', role_a: 'staff', role_b: 'booth', scans: 1, points: 10, last_at: null },
        ],
      },
    }
    const csv = renderCsv(await buildReport('dday', new URLSearchParams(), NOW))
    expect(csv).not.toContain('Staf Satu')
    expect(csv).toContain('"Robot","Booth","2","3","30"')
  })
})

describe('reports', () => {
  it('the sponsor report falls back to the first sponsor and ignores a malformed booth', async () => {
    const report = await buildReport('sponsor', new URLSearchParams({ sponsor: 'unknown', booth: 'x' }), NOW)
    expect(state.sponsorAsked).toEqual(['telkom'])
    expect(state.boothAsked).toEqual([])
    expect(report.fileTag).toBe('telkom')
    expect(report.blocks.some((b) => b.kind === 'unavailable' && b.title === 'Booth')).toBe(true)
  })

  it('the engagement report says which parts failed instead of showing zeros', async () => {
    state.overview = { generated_at: NOW.toISOString(), dday: null, arcade: null, web: null, scroll: null }
    const report = await buildReport('engagement', new URLSearchParams(), NOW)
    expect(report.blocks.filter((b) => b.kind === 'unavailable').map((b) => b.title)).toEqual([
      'Engagement di lokasi',
      'Point dan quest',
      'Perilaku di website',
    ])
    // Renders even with nothing to show.
    expect(Buffer.from(renderPdf(report)).subarray(0, 5).toString()).toBe('%PDF-')
  })

  it('names files after the report, its day or sponsor, and the date it was made', async () => {
    const report = await buildReport('registrations', new URLSearchParams(), NOW)
    expect(reportFilename(report, 'csv')).toBe('itb-insight-registrations-2026-12-02.csv')
    expect(reportFilename({ ...report, slug: 'engagement', fileTag: '2026-11-28' }, 'pdf')).toBe(
      'itb-insight-engagement-2026-11-28-2026-12-02.pdf',
    )
    expect(reportFilename({ ...report, fileTag: '../../etc' }, 'pdf')).toBe('itb-insight-registrations-2026-12-02.pdf')
  })
})

describe('all sponsors and all booths', () => {
  it('covers every sponsor, saying which ones failed', async () => {
    const report = await buildReport('sponsors', new URLSearchParams(), NOW)
    expect(state.sponsorAsked.sort()).toEqual(['pertamina', 'telkom'])
    const csv = renderCsv(report)
    expect(csv).toContain('"Pertamina","100","7","7","1"')
    expect(csv).toContain('"Telkom","","","",""')
    expect(report.blocks.filter((b) => b.kind === 'heading').map((b) => b.title)).toEqual(['Telkom', 'Pertamina'])
  })

  it('covers every booth with its busiest hour', async () => {
    state.allBooths = [
      {
        booth_id: 'b1',
        name: 'Robot Arena',
        category: 'play-tech',
        visitors: 3,
        points: 30,
        checked_in: 10,
        days: [{ day: '2026-11-28', visitors: 3, points: 30, hours: [{ hour: 9, visitors: 1 }, { hour: 10, visitors: 2 }] }],
      },
      { booth_id: 'b2', name: 'Sepi', category: 'show-tech', visitors: 0, points: 0, checked_in: 10, days: [] },
    ]
    const report = await buildReport('booths', new URLSearchParams(), NOW)
    const csv = renderCsv(report)
    expect(csv).toContain('"Robot Arena","Play-Tech","3","30","30","28/11 10.00 (2)"')
    expect(csv).toContain('"Sepi","Show-Tech","0","0","0","—"')
    expect(Buffer.from(renderPdf(report)).subarray(0, 5).toString()).toBe('%PDF-')
  })

  it('says so when the booth query fails', async () => {
    state.allBooths = null
    const report = await buildReport('booths', new URLSearchParams(), NOW)
    expect(report.blocks).toEqual([{ kind: 'unavailable', title: 'Booth', reason: 'sumber datanya gagal dibaca saat laporan dibuat' }])
  })
})
