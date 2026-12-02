import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createFakeDb, type FakeCall, type FakeDb } from '../../../../tests/support/fake-supabase'
import type { HogQLResult } from '@/lib/analytics/posthog-query'

const state = vi.hoisted(() => ({
  db: undefined as unknown as FakeDb,
  answers: {} as Record<string, HogQLResult | null>,
  queries: {} as Record<string, string>,
  boardFails: false,
}))

vi.mock('next/cache', () => ({ unstable_cache: (fn: (...args: unknown[]) => unknown) => fn }))
vi.mock('@/lib/supabase/server', async () => {
  const { createFakeClient } = await import('../../../../tests/support/fake-supabase')
  return { createServiceClient: () => createFakeClient(state.db) }
})
vi.mock('@/lib/analytics/posthog-query', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/analytics/posthog-query')>()
  return {
    ...original,
    hogql: async (name: string, query: string) => {
      state.queries[name] = query
      return state.answers[name] ?? null
    },
  }
})
vi.mock('@/lib/arcade', () => ({
  getArcadeSettings: async () => ({
    opensAt: '2026-11-28T06:00:00+07:00',
    freezesAt: '2026-11-28T14:50:00+07:00',
    claimsCloseAt: '2026-11-28T18:30:00+07:00',
    syncGraceMinutes: 10,
    pausedAt: null,
    resultsPublishedAt: null,
  }),
  getArcadeBoard: async () => {
    if (state.boardFails) throw new Error('arcade_leaderboard: boom')
    return { players: 1, entries: [{ rank: 1, userId: 'u1', name: 'X', institution: null, points: 10 }], staff: [{ userId: 'c1', points: 5 }] }
  },
}))

const { selectAllParallel } = await import('./query')
const { getWebJourney, pathFigures } = await import('./webJourney')
const { getEngagementRecap, parseDay } = await import('./engagement')

const rows = (...results: unknown[][]): HogQLResult => ({ columns: [], results })
const rangeOf = (call: FakeCall) => call.filters.find((f) => f.method === 'range')?.args as [number, number] | undefined

beforeEach(() => {
  vi.stubEnv('POSTHOG_PROJECT_ID', '42')
  vi.stubEnv('POSTHOG_PERSONAL_API_KEY', 'phx_test')
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_REGION', 'us')
  vi.stubEnv('VERCEL_ENV', '')
  vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', '')
  state.db = createFakeDb(() => ({ data: [], error: null, count: 0 }))
  state.answers = {}
  state.queries = {}
  state.boardFails = false
})

afterEach(() => vi.unstubAllEnvs())

describe('selectAllParallel', () => {
  it('reads the count from the first page and fetches the rest', async () => {
    const all = Array.from({ length: 2500 }, (_, i) => ({ i }))
    state.db = createFakeDb((call) => {
      const [from, to] = rangeOf(call) ?? [0, 999]
      return { data: all.slice(from, to + 1), error: null, count: all.length }
    })
    const got = await selectAllParallel<{ i: number }>((s) => s.from('booth_scan_events').select('i', { count: 'exact' }).order('id'))
    expect(got.map((r) => r.i)).toEqual(all.map((r) => r.i))
    expect(state.db.calls.map(rangeOf)).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ])
  })

  it('throws on a failed page', async () => {
    state.db = createFakeDb((call) =>
      rangeOf(call)?.[0] === 1000 ? { data: null, error: { message: 'boom' } } : { data: Array(1000).fill({}), error: null, count: 1500 },
    )
    await expect(selectAllParallel((s) => s.from('t').select('*', { count: 'exact' }).order('id'))).rejects.toThrow('boom')
  })
})

describe('website journey', () => {
  it('normalizes pages, merges them, and hides groups under 3 sessions', async () => {
    state.answers['journey-sessions'] = rows([100, 2.4, 61, 55, 40, 30, 20, 8, 2])
    state.answers['journey-entry-exit'] = rows(
      ['/', '/arcade', 50],
      ['/arcade/', '/', 30],
      ['/rsvp/Ab3dEf9hIjKlMn0pQrStUv', '/rsvp/Zz9yXw8vUt7sRq6pOn5mLk', 2],
      ['/rsvp/Cd4eFg0hIjKlMn1pQrStUv', '/', 2],
    )
    state.answers['journey-sequences'] = rows([['/', '/', '/arcade', '/arcade/qr'], 40], [['/arcade'], 30], [['/', '/event-map'], 2])

    const journey = await getWebJourney(new Date('2026-12-02T07:00:00Z'))
    expect(journey).toMatchObject({
      sessions: 100,
      pages_per_session: 2.4,
      median_session_s: 61,
      engaged_sessions: 55,
      coverage_pct: 72,
    })
    expect(journey?.depth.map((d) => d.count)).toEqual([40, 30, 20, 8, 2])
    expect(journey?.entries).toEqual([
      { label: '/', count: 50 },
      { label: '/arcade', count: 30 },
      { label: '/rsvp/:token', count: 4 },
    ])
    expect(journey?.exits).toEqual([
      { label: '/arcade', count: 50 },
      { label: '/', count: 32 },
    ])
    expect(journey?.paths).toEqual([{ label: '/ → /arcade → /arcade/qr', count: 40 }])
    expect(journey?.transitions).toEqual([
      { label: '/ → /arcade', count: 40 },
      { label: '/arcade → /arcade/qr', count: 40 },
    ])
  })

  it('keeps the rest when the sequence query fails', async () => {
    state.answers['journey-sessions'] = rows([10, 1, 5, 2, 8, 2, 0, 0, 0])
    state.answers['journey-entry-exit'] = rows(['/', '/', 10])
    const journey = await getWebJourney()
    expect(journey?.paths).toBeNull()
    expect(journey?.transitions).toBeNull()
    expect(journey?.coverage_pct).toBeNull()
    expect(journey?.entries).toEqual([{ label: '/', count: 10 }])
  })

  it('is unavailable when the session query fails, and mocked without PostHog', async () => {
    expect(await getWebJourney()).toBeNull()
    vi.stubEnv('POSTHOG_PERSONAL_API_KEY', '')
    expect((await getWebJourney())?.sessions).toBeGreaterThan(0)
  })

  it('pathFigures collapses reloads before counting', () => {
    expect(pathFigures([{ pages: ['/a', '/a', '/a'], count: 9 }]).paths).toEqual([])
  })
})

describe('engagement recap adapter', () => {
  it('parses the day from the URL', () => {
    expect(parseDay('2026-11-28')).toBe('2026-11-28')
    expect(parseDay(['2026-11-28', 'x'])).toBe('2026-11-28')
    expect(parseDay('28-11-2026')).toBeNull()
    expect(parseDay("2026-11-28' or 1=1")).toBeNull()
    expect(parseDay(undefined)).toBeNull()
  })

  it('builds both recaps from Supabase, leaving the committee out', async () => {
    state.db = createFakeDb((call) => {
      const data: Record<string, unknown[]> = {
        booths: [{ id: 'b1', name: 'Robot', category: 'show-tech', is_active: true }],
        booth_scan_events: [
          { user_id: 'u1', booth_id: 'b1', kind: 'visit', points_awarded: 10, captured_at: '2026-11-28T03:00:00Z', scanned_at: '2026-11-28T03:00:00Z' },
          { user_id: 'c1', booth_id: 'b1', kind: 'visit', points_awarded: 5, captured_at: '2026-11-28T02:00:00Z', scanned_at: '2026-11-28T02:00:00Z' },
        ],
        gate_check_ins: [{ user_id: 'u1', checked_in_at: '2026-11-28T02:30:00Z' }],
        profiles: [],
        admin_roles: [],
      }
      const rowsFor = data[call.table] ?? []
      return { data: rowsFor, error: null, count: rowsFor.length }
    })
    const { dday, arcade } = await getEngagementRecap(null)
    expect(dday?.day).toBe('2026-11-28')
    expect(dday?.totals).toMatchObject({ visitors: 1, checked_in: 1, booth_scans: 1, points: 10, committee_excluded: 1 })
    expect(arcade?.players).toBe(1)
    // Presence is read for the chosen day only.
    const presence = state.db.calls.find((c) => c.table === 'booth_presence')
    expect(presence?.filters.find((f) => f.method === 'gte')?.args).toEqual(['first_seen_at', '2026-11-27T17:00:00.000Z'])
  })

  it('returns nulls when a read fails', async () => {
    state.boardFails = true
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await getEngagementRecap(null)).toEqual({ dday: null, arcade: null })
  })
})
