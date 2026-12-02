import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createFakeDb, writesTo, type FakeDb } from '../../../../../tests/support/fake-supabase'

const state = vi.hoisted(() => ({
  db: undefined as unknown as FakeDb,
  auth: { ok: true } as Record<string, unknown>,
  days: [] as string[],
}))

vi.mock('@/lib/supabase/server', async () => {
  const { createFakeClient } = await import('../../../../../tests/support/fake-supabase')
  return { createServiceClient: () => createFakeClient(state.db) }
})
vi.mock('@/lib/admin', () => ({ getScopedUser: async () => state.auth }))
vi.mock('@/features/admin/data/staffLogData', async () => {
  const { buildStaffLog } = await import('@/features/admin/data/staffLog')
  return {
    staffLogDay: async () => '2026-11-28',
    getStaffLog: async (day: string) => {
      state.days.push(day)
      return buildStaffLog({
        day,
        people: new Map([['s1', { name: 'Gita Gate', role_a: 'staff', role_b: 'field' }], ['v1', { name: 'Vina', role_a: null, role_b: null }]]),
        accountByEmail: new Map(),
        booths: new Map(),
        tiers: new Map(),
        checkIns: [{ id: 'g1', user_id: 'v1', checked_in_by: 's1', gate_name: 'gate_a', check_in_type: 'staff_scan', checked_in_at: `${day}T08:00:00+07:00` }],
        scans: [],
        claims: [],
        assignments: [],
        duties: [],
        audits: [],
      })
    },
  }
})

const { GET } = await import('./route')
const call = (query: string) => GET(new NextRequest(`https://insight.test/api/admin/staff-log${query}`))

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fake.supabase.co')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'fake')
  state.auth = { ok: true, user: { id: 'admin-1' }, role: 'admin' }
  state.db = createFakeDb(() => ({ data: { id: 'audit-1' }, error: null }))
  state.days = []
})

describe('GET /api/admin/staff-log', () => {
  it('refuses non-admins before reading anything', async () => {
    state.auth = { ok: false, code: 'ADMIN_ONLY', message: 'no', status: 403 }
    expect((await call('?format=csv')).status).toBe(403)
    expect(state.days).toEqual([])
  })

  it('rejects unknown formats', async () => {
    expect((await call('?format=xlsx')).status).toBe(400)
  })

  it('always returns D-Day, whatever day is asked for, with names, and audit-logs the download', async () => {
    const res = await call('?format=csv&day=2026-12-01')
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="itb-insight-log-staff-2026-11-28-dibuat-\d{4}-\d{2}-\d{2}\.csv"$/)
    const csv = await res.text()
    expect(csv).toContain('"Gita Gate","staff / field","Gate A","Vina"')
    const [audit] = writesTo(state.db, 'audit_logs')
    expect(audit.payload).toMatchObject({ user_id: 'admin-1', action: 'STAFF_LOG_EXPORT', metadata: { day: '2026-11-28', format: 'csv', events: 1 } })
  })

  it('returns the analysis as PDF or summary CSV', async () => {
    expect((await call('?format=pdf')).headers.get('content-type')).toBe('application/pdf')
    expect(await (await call('?format=summary')).text()).toContain('Log aktivitas staff')
  })
})
