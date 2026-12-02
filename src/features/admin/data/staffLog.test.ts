import { describe, expect, it } from 'vitest'

import { toCsv } from '@/lib/csv'
import { renderPdf } from '@/features/admin/reports/render-pdf'
import { staffLogReport } from '@/features/admin/reports/staffLogReport'

import { buildStaffLog, EVENT_COLUMNS, eventRows, metadataText, type StaffLogInput } from './staffLog'

const at = (clock: string, day = '2026-11-28') => `${day}T${clock}:00+07:00`

function input(): StaffLogInput {
  return {
    day: '2026-11-28',
    people: new Map([
      ['s-gate', { name: 'Gita Gate', role_a: 'staff', role_b: 'field' }],
      ['s-booth', { name: 'Bima Booth', role_a: 'staff', role_b: 'booth' }],
      ['s-admin', { name: 'Ayu Admin', role_a: 'admin', role_b: null }],
      ['v1', { name: 'Vina Visitor', role_a: null, role_b: null }],
      ['v2', { name: 'Vino Visitor', role_a: null, role_b: null }],
    ]),
    accountByEmail: new Map([['bima@itb.ac.id', 's-booth']]),
    booths: new Map([['b1', 'Robot Arena']]),
    tiers: new Map([['t1', 'Sticker']]),
    checkIns: [
      { id: 'g1', user_id: 'v1', checked_in_by: 's-gate', gate_name: 'gate_a', check_in_type: 'staff_scan', checked_in_at: at('08:00') },
      { id: 'g2', user_id: 'v2', checked_in_by: null, gate_name: 'gate_a', check_in_type: 'self_scan', checked_in_at: at('08:05') },
      { id: 'g0', user_id: 'v2', checked_in_by: 's-gate', gate_name: 'gate_a', check_in_type: 'staff_scan', checked_in_at: at('08:00', '2026-11-27') },
    ],
    scans: [
      { id: 'e1', user_id: 'v1', booth_id: 'b1', kind: 'visit', points_awarded: 10, bonus_points: 0, awarded_by: 's-booth', captured_at: at('09:00'), scanned_at: at('09:00'), flags: [] },
      { id: 'e2', user_id: 'v2', booth_id: 'b1', kind: 'bonus', points_awarded: 5, bonus_points: 5, awarded_by: 's-booth', captured_at: at('09:30'), scanned_at: at('09:45'), flags: [] },
      { id: 'e3', user_id: 'v1', booth_id: null, kind: 'manual', points_awarded: -10, bonus_points: 0, awarded_by: 's-admin', captured_at: at('13:00'), scanned_at: at('13:00'), flags: [] },
    ],
    claims: [{ id: 'c1', user_id: 'v1', tier_id: 't1', claimed_by: 's-admin', claimed_at: at('15:00'), points_at_claim: 120 }],
    assignments: [
      { id: 'a1', email: 'bima@itb.ac.id', booth_id: 'b1', assigned_by: 's-admin', assigned_at: at('07:00'), revoked_by: null, revoked_at: null },
      { id: 'a2', email: 'noacct@itb.ac.id', booth_id: 'b1', assigned_by: null, assigned_at: at('07:00', '2026-11-20'), revoked_by: 's-admin', revoked_at: at('12:00') },
      { id: 'a3', email: 'old@itb.ac.id', booth_id: 'b1', assigned_by: null, assigned_at: at('07:00', '2026-11-01'), revoked_by: null, revoked_at: at('07:00', '2026-11-02') },
    ],
    duties: [{ email: 'bima@itb.ac.id', duty: 'prize_desk', assigned_at: at('06:00'), revoked_at: null }],
    audits: [
      {
        id: 'l1',
        user_id: null,
        action: 'PROFILE_ROLE_CHANGED',
        target_table: 'profiles',
        record_id: 's-booth',
        metadata: { from: { role_a: 'staff', role_b: 'field', role_c: null }, to: { role_a: 'staff', role_b: 'booth', role_c: null } },
        created_at: at('07:30'),
      },
      // Already in booth_scan_events: not repeated.
      { id: 'l2', user_id: 's-booth', action: 'BOOTH_POINTS_AWARDED', target_table: 'booth_scan_events', record_id: null, metadata: { visitorId: 'v1' }, created_at: at('09:00') },
      { id: 'l3', user_id: 's-gate', action: 'GATE_CHECK_IN_STAFF_SCAN', target_table: 'visitor_tickets', record_id: 'x', metadata: { gateName: 'gate_a', visitorEmail: 'vina@mail.com' }, created_at: at('08:00') },
      { id: 'l4', user_id: 's-admin', action: 'ARCADE_PROOF_VOIDED', target_table: 'sidequest_submissions', record_id: 'sub1', metadata: { visitorId: 'v2', phone: '0812', reason: 'blur' }, created_at: at('11:00') },
    ],
  }
}

describe('buildStaffLog', () => {
  const log = buildStaffLog(input())

  it('puts names next to ids and leaves other days out', () => {
    const rows = eventRows(log)
    expect(rows).toHaveLength(10)
    const award = rows.find((r) => r[12] === 'e1')
    expect(award).toEqual(['28/11 09:00:00', 'Point booth', 'Contribution', 'Bima Booth', 'staff / booth', 'Robot Arena', 'Vina Visitor', 10, '', 'booth_scan_events', 's-booth', 'v1', 'e1'])
    expect(rows.find((r) => r[12] === 'g2')?.[3]).toBe('Visitor sendiri')
    expect(rows.some((r) => r[12] === 'g0')).toBe(false)
  })

  it('does not repeat audit rows whose event comes from its own table', () => {
    expect(log.events.some((e) => e.recordId === 'l2' || e.recordId === 'l3')).toBe(false)
  })

  it('never writes emails or phone numbers', () => {
    const csv = toCsv([EVENT_COLUMNS, ...eventRows(log)])
    expect(csv).not.toContain('vina@mail.com')
    expect(csv).not.toContain('0812')
    expect(csv).toContain('reason: blur')
    expect(metadataText({ email: 'a@b.c', ip_address: '1.2.3.4', qrCode: 'x', ok: 1 })).toBe('ok: 1')
  })

  it('logs role switches with who and what changed', () => {
    expect(log.roleChanges).toEqual([{ at: '28/11 07:30:00', profile: 'Bima Booth', from: 'staff / field / –', to: 'staff / booth / –', by: 'Sistem / SQL editor' }])
  })

  it('flags corrections and late offline syncs', () => {
    const notable = log.events.filter((e) => e.notable).map((e) => e.recordId)
    expect(notable).toEqual(expect.arrayContaining(['e2', 'e3', 'l1', 'l4', 'a2']))
    expect(log.events.find((e) => e.recordId === 'e2')?.detail).toBe('termasuk bonus 5; disinkron 15 menit kemudian (offline)')
    expect(log.events.find((e) => e.recordId === 'e3')).toMatchObject({ kind: 'Koreksi point', action: 'Point dikurangi', location: 'Help desk' })
  })

  it('works out where each staff member was stationed', () => {
    const bima = log.staff.find((s) => s.id === 's-booth')
    expect(bima).toMatchObject({ name: 'Bima Booth', stations: [{ location: 'Robot Arena', count: 2 }], awards: 2, points: 15 })
    expect(log.stations.find((s) => s.location === 'Gate A')).toMatchObject({ type: 'Gate', staff: ['Gita Gate'], actions: 1 })
  })

  it('keeps the roster that applied that day, naming people without an account by email', () => {
    expect(log.roster.map((r) => [r.staff, r.revokedBy])).toEqual([
      ['Bima Booth', null],
      ['noacct@itb.ac.id (belum punya akun)', 'Ayu Admin'],
    ])
    expect(log.duties).toEqual([{ staff: 'Bima Booth', duty: 'Meja hadiah', assignedAt: '28/11 06:00:00', revokedAt: null }])
  })

  it('renders the analysis as a PDF marked confidential', () => {
    const report = staffLogReport(log, new Date('2026-12-02T07:00:00Z'))
    expect(report.footer).toContain('RAHASIA')
    expect(Buffer.from(renderPdf(report)).subarray(0, 5).toString()).toBe('%PDF-')
  })
})
