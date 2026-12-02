import { describe, expect, it } from 'vitest'

import {
  buildArcadeRecap,
  buildDDayRecap,
  eventDays,
  pickDay,
  pointBands,
  type BoothRow,
  type CheckInRow,
  type ScanRow,
  type SubmissionRow,
} from './engagementRecap'

const at = (clock: string, day = '2026-11-28') => `${day}T${clock}:00+07:00`
const AREA: Record<string, string> = { 'play-tech': 'Play-Tech', 'show-tech': 'Show-Tech' }
const areaLabel = (category: string) => AREA[category] ?? category

const booths: BoothRow[] = [
  { id: 'b1', name: 'Drone Race', category: 'play-tech', is_active: true },
  { id: 'b2', name: 'VR', category: 'play-tech', is_active: true },
  { id: 'b3', name: 'Robot', category: 'show-tech', is_active: true },
  { id: 'b4', name: 'Quiet', category: 'show-tech', is_active: true },
]

const scan = (user: string, booth: string | null, clock: string, points = 10, kind = 'visit', day?: string): ScanRow => ({
  user_id: user,
  booth_id: booth,
  kind,
  points_awarded: points,
  captured_at: at(clock, day),
  scanned_at: at(clock, day),
})

// u1–u3: gate, then Drone Race → VR → Robot. u4: no gate, Robot twice (a bonus). c1: committee.
const checkIns: CheckInRow[] = [
  ...['u1', 'u2', 'u3'].map((user) => ({ user_id: user, checked_in_at: at('08:00') })),
  { user_id: 'c1', checked_in_at: at('07:00') },
]
const scans: ScanRow[] = [
  ...['u1', 'u2', 'u3'].flatMap((user) => [scan(user, 'b1', '08:10'), scan(user, 'b2', '08:30'), scan(user, 'b3', '09:00')]),
  scan('u4', 'b3', '10:00'),
  scan('u4', 'b3', '10:30', 5, 'bonus'),
  scan('c1', 'b1', '07:30'),
  scan('u1', 'b4', '12:00', 10, 'visit', '2026-11-27'), // another day
  scan('u2', null, '13:00', 7, 'manual'), // help-desk correction, no booth
]
const committee = new Set(['c1'])

const submissions: SubmissionRow[] = [
  ...['u1', 'u2', 'u3'].map((user) => ({ quest_id: 'q-gate', user_id: user, status: 'approved', points_awarded: 20, submitted_at: at('08:00'), source: 'gate' })),
  { quest_id: 'q-proof', user_id: 'u4', status: 'pending', points_awarded: 0, submitted_at: at('10:40'), source: 'proof' },
  { quest_id: 'q-proof', user_id: 'u1', status: 'rejected', points_awarded: 0, submitted_at: at('09:10'), source: 'proof' },
  { quest_id: 'q-gate', user_id: 'c1', status: 'approved', points_awarded: 20, submitted_at: at('07:00'), source: 'gate' },
]

function recap() {
  return buildDDayRecap({
    day: '2026-11-28',
    days: eventDays(scans, checkIns, committee),
    booths,
    areaLabel,
    scans,
    checkIns,
    presence: [
      { user_id: 'u1', booth_id: 'b1', first_seen_at: at('08:05'), last_seen_at: at('08:17') },
      { user_id: 'u2', booth_id: 'b1', first_seen_at: at('08:05'), last_seen_at: at('08:07') }, // under 5 minutes
      { user_id: 'c1', booth_id: 'b1', first_seen_at: at('07:30'), last_seen_at: at('08:30') },
    ],
    submissions,
    claims: [{ tier_id: 't1', user_id: 'u1', claimed_at: at('15:00') }],
    committee,
    represented: new Map([['u1', 2]]),
    boothTarget: 3,
    visitMinSeconds: 300,
  })
}

describe('buildDDayRecap', () => {
  it('counts the day, leaving the committee and other days out', () => {
    const { totals } = recap()
    expect(totals).toEqual({
      visitors: 4,
      checked_in: 3,
      represented: 2,
      booth_visitors: 4,
      booth_visits: 10,
      booth_scans: 11,
      points: 105,
      committee_excluded: 1,
    })
  })

  it('infers the typical route from the gate', () => {
    expect(recap().journey.route).toEqual([
      { step: 1, label: 'Gate', count: 3, share: 75 },
      { step: 2, label: 'Play-Tech', count: 3, share: 100 },
      { step: 3, label: 'Show-Tech', count: 3, share: 100 },
    ])
  })

  it('lists routes and transitions taken by at least 3 visitors only', () => {
    const { journey } = recap()
    expect(journey.area_routes).toEqual([{ label: 'Gate → Play-Tech → Show-Tech', count: 3 }])
    expect(journey.transitions).toEqual([
      { label: 'Drone Race → VR', count: 3 },
      { label: 'VR → Robot', count: 3 },
    ])
    expect(journey.area_flows).toEqual([
      { label: 'Play-Tech → Play-Tech', count: 3 },
      { label: 'Play-Tech → Show-Tech', count: 3 },
    ])
    // u4's single stop is not a route; first and last stops are per-booth counts.
    expect(journey.first_stops).toEqual([
      { label: 'Drone Race', count: 3 },
      { label: 'Robot', count: 1 },
    ])
    expect(journey.last_stops).toEqual([{ label: 'Robot', count: 4 }])
    expect(journey.multi_stop).toBe(3)
  })

  it('times the route', () => {
    expect(recap().journey.medians).toEqual({
      checkin_to_first_scan_s: 600,
      between_booths_s: 1500,
      first_to_last_scan_s: 3000,
    })
  })

  it('builds the depth funnel and the stop bands', () => {
    const { depth, journey } = recap()
    expect(depth.map((d) => d.count)).toEqual([4, 3, 4, 0, 3, 3, 1])
    expect(journey.stops.find((band) => band.label === '2–4 booth')?.count).toBe(3)
    expect(journey.stops.find((band) => band.label === '1 booth')?.count).toBe(1)
  })

  it('summarises booths and areas, including inactive ones with no scans', () => {
    const { booths: rows, areas } = recap()
    const robot = rows.find((b) => b.id === 'b3')
    expect(robot).toMatchObject({ visitors: 4, scans: 5, points: 45, bonus_visitors: 1, first_stop: 1, last_stop: 4 })
    expect(rows.find((b) => b.id === 'b4')).toMatchObject({ visitors: 0, scans: 0 })
    expect(areas).toEqual([
      { category: 'show-tech', label: 'Show-Tech', booths: 2, visitors: 4, visits: 4 },
      { category: 'play-tech', label: 'Play-Tech', booths: 2, visitors: 3, visits: 6 },
    ])
  })

  it('keeps only presence visits of 5 minutes or more, committee left out', () => {
    const r = recap()
    expect(r.presence).toEqual({ visitors: 2, visits: 1, median_dwell_s: 720 })
    expect(r.booths.find((b) => b.id === 'b1')).toMatchObject({ presence_visits: 1, median_dwell_s: 720 })
  })

  it('draws 30-minute slots from the first to the last activity', () => {
    const { timeline } = recap()
    expect(timeline[0]).toEqual({ slot: '08.00', check_ins: 3, scans: 3, active: 3 })
    expect(timeline.at(-1)).toEqual({ slot: '10.30', check_ins: 0, scans: 1, active: 1 })
    expect(timeline.map((t) => t.slot)).toEqual(['08.00', '08.30', '09.00', '09.30', '10.00', '10.30'])
  })
})

describe('event days', () => {
  it('lists days with activity, newest first', () => {
    expect(eventDays(scans, checkIns, committee)).toEqual([
      { day: '2026-11-28', check_ins: 3, scans: 11 },
      { day: '2026-11-27', check_ins: 0, scans: 1 },
    ])
  })

  it('prefers the requested day, then the arcade day, then the latest', () => {
    const days = eventDays(scans, checkIns, committee)
    expect(pickDay('2026-11-27', days, '2026-11-28', '2026-12-02')).toBe('2026-11-27')
    expect(pickDay('2026-01-01', days, '2026-11-28', '2026-12-02')).toBe('2026-11-28')
    expect(pickDay(null, days, null, '2026-12-02')).toBe('2026-11-28')
    expect(pickDay(null, [], null, '2026-12-02')).toBe('2026-12-02')
  })
})

describe('buildArcadeRecap', () => {
  const recapArcade = () =>
    buildArcadeRecap({
      settings: { opensAt: at('06:00'), freezesAt: at('14:50'), resultsPublishedAt: null },
      board: [
        { userId: 'u1', points: 80 },
        { userId: 'u2', points: 87 },
        { userId: 'u3', points: 80 },
        { userId: 'u4', points: 15 },
      ],
      booths,
      scans,
      quests: [
        { id: 'q-gate', slug: 'arcade-registrasi-dday', title: 'Registrasi D-Day', points: 20, verify: 'auto_gate' },
        { id: 'q-proof', slug: 'arcade-follow-ig', title: 'Follow IG', points: 10, verify: 'proof' },
      ],
      submissions,
      collections: [
        { slug: 'play-2', title: 'Play-Tech 2', rule: 'count_in', categories: ['play-tech'], min_total: 2, min_per_category: null, bonus: 20 },
        { slug: 'both', title: 'Semua area', rule: 'each_of', categories: ['play-tech', 'show-tech'], min_total: null, min_per_category: 1, bonus: 10 },
      ],
      tiers: [
        { id: 't1', tier_number: 101, reward_name: 'Sticker', total_stock: 500, is_active: true },
        { id: 't2', tier_number: 102, reward_name: 'Mug', total_stock: 5, is_active: true },
      ],
      claims: [
        { tier_id: 't1', user_id: 'u1', claimed_at: at('15:00') },
        { tier_id: 't1', user_id: 'c1', claimed_at: at('15:00') },
      ],
      committee,
    })

  it('summarises the board', () => {
    const r = recapArcade()
    expect(r).toMatchObject({ players: 4, points_total: 262, points_median: 80, points_max: 87, quest_players: 3 })
    expect(r.histogram.find((band) => band.label === '50–99 point')?.count).toBe(3)
  })

  it('splits points by where they came from, with the board rules', () => {
    const sources = Object.fromEntries(recapArcade().sources.map((s) => [s.key, s.points]))
    // Booth contributions in the window: 9 × 10 for u1–u3 + 10 for u4; u1's other-day scan is outside it.
    expect(sources).toEqual({ booth: 100, booth_bonus: 5, manual: 7, quest_gate: 60, collection: 90 })
  })

  it('counts quests, collections and prizes without the committee', () => {
    const r = recapArcade()
    expect(r.quests).toEqual([
      { slug: 'arcade-registrasi-dday', title: 'Registrasi D-Day', points: 20, verify: 'auto_gate', participants: 3, approved: 3, pending: 0, rejected: 0 },
      { slug: 'arcade-follow-ig', title: 'Follow IG', points: 10, verify: 'proof', participants: 2, approved: 0, pending: 1, rejected: 1 },
    ])
    expect(r.collections).toEqual([
      { slug: 'play-2', title: 'Play-Tech 2', bonus: 20, completed: 3 },
      { slug: 'both', title: 'Semua area', bonus: 10, completed: 3 },
    ])
    expect(r.prizes).toEqual([
      { tier: 101, name: 'Sticker', stock: 500, claimed: 1 },
      { tier: 102, name: 'Mug', stock: 5, claimed: 0 },
    ])
  })
})

describe('pointBands', () => {
  it('bands the points with an open top band', () => {
    const bands = pointBands([1, 24, 25, 99, 400, 1000])
    expect(bands[0]).toEqual({ label: '1–24 point', count: 2 })
    expect(bands.at(-1)).toEqual({ label: '400+ point', count: 2 })
  })
})
