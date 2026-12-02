import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createFakeDb, writesTo, type FakeDb } from '../../../../../../tests/support/fake-supabase'
import type { Report } from '@/features/admin/reports/types'

const state = vi.hoisted(() => ({
  db: undefined as unknown as FakeDb,
  auth: { ok: true } as Record<string, unknown>,
  built: [] as Array<{ slug: string; filters: string }>,
  fail: false,
}))

vi.mock('@/lib/supabase/server', async () => {
  const { createFakeClient } = await import('../../../../../../tests/support/fake-supabase')
  return { createServiceClient: () => createFakeClient(state.db) }
})
vi.mock('@/lib/admin', () => ({ getScopedUser: async () => state.auth }))
vi.mock('@/features/admin/reports/build', () => ({
  buildReport: async (slug: string, filters: URLSearchParams): Promise<Report> => {
    state.built.push({ slug, filters: filters.toString() })
    if (state.fail) throw new Error('adapter down')
    return {
      slug: slug as Report['slug'],
      title: 'Engagement',
      subtitle: 'Uji',
      period: 'Sabtu, 28 November 2026',
      source: 'Supabase',
      generatedAt: '2026-12-02T07:00:00Z',
      fileTag: '2026-11-28',
      notes: ['Agregat saja.'],
      blocks: [{ kind: 'stats', items: [{ label: 'Visitor', value: '1.204' }] }],
    }
  },
  reportFilename: (report: Report, format: string) => `itb-insight-${report.slug}-${report.fileTag}.${format}`,
}))

const { GET } = await import('./route')

const call = (report: string, query = '') =>
  GET(new NextRequest(`https://insight.test/api/admin/reports/${report}${query}`), { params: Promise.resolve({ report }) })

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://fake.supabase.co')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'fake')
  state.auth = { ok: true, user: { id: 'admin-1', email: 'admin@insight.id' }, role: 'admin' }
  state.db = createFakeDb(() => ({ data: { id: 'audit-1' }, error: null }))
  state.built = []
  state.fail = false
})

describe('GET /api/admin/reports/[report]', () => {
  it('refuses non-admins before building anything', async () => {
    state.auth = { ok: false, code: 'ADMIN_ONLY', message: 'no', status: 403 }
    const res = await call('engagement', '?format=pdf')
    expect(res.status).toBe(403)
    expect(state.built).toEqual([])
    expect(state.db.calls).toEqual([])
  })

  it('rejects unknown reports and formats', async () => {
    expect((await call('profiles', '?format=csv')).status).toBe(404)
    expect((await call('engagement', '?format=xlsx')).status).toBe(400)
    expect(state.built).toEqual([])
  })

  it('returns a PDF download and records it in the audit log', async () => {
    const res = await call('engagement', '?format=pdf&day=2026-11-28')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/pdf')
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="itb-insight-engagement-2026-11-28.pdf"')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    const bytes = Buffer.from(await res.arrayBuffer())
    expect(bytes.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4')

    const [audit] = writesTo(state.db, 'audit_logs')
    expect(audit.payload).toMatchObject({
      user_id: 'admin-1',
      action: 'REPORT_EXPORT_ENGAGEMENT',
      metadata: { report: 'engagement', format: 'pdf', filters: { day: '2026-11-28' } },
    })
  })

  it('returns the same report as CSV', async () => {
    const res = await call('web', '?format=csv')
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8')
    expect(await res.text()).toContain('"Visitor","1.204",""')
  })

  it('defaults to PDF', async () => {
    expect((await call('feedback')).headers.get('content-type')).toBe('application/pdf')
  })

  it('passes on only well-formed page filters', async () => {
    await call('sponsor', '?format=csv&sponsor=telkom&booth=not-a-uuid&day=28-11-2026&extra=x')
    expect(state.built).toEqual([{ slug: 'sponsor', filters: 'sponsor=telkom' }])
  })

  it('says so when a report cannot be built, without an audit entry', async () => {
    state.fail = true
    const res = await call('overview', '?format=pdf')
    expect(res.status).toBe(500)
    expect(writesTo(state.db, 'audit_logs')).toEqual([])
  })
})
