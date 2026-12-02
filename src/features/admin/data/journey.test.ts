import { describe, expect, it } from 'vitest'

import { collapse, firstStops, median, normalizePath, quantile, routeLabel, stopBand, topCounts, typicalRoute } from './journey'

describe('firstStops', () => {
  it('orders by time and keeps the first visit to each place', () => {
    const stops = firstStops([
      { key: 'b', at: 30 },
      { key: 'a', at: 10 },
      { key: 'a', at: 50 }, // a later bonus at a: not a new stop
      { key: 'c', at: 40 },
    ])
    expect(stops).toEqual([
      { key: 'a', at: 10 },
      { key: 'b', at: 30 },
      { key: 'c', at: 40 },
    ])
  })
})

describe('collapse', () => {
  it('merges consecutive repeats only', () => {
    expect(collapse(['a', 'a', 'b', 'a', 'a'])).toEqual(['a', 'b', 'a'])
  })
})

describe('topCounts', () => {
  it('drops groups below the minimum and sorts by count, then label', () => {
    const counts = new Map([
      ['x', 5],
      ['b', 3],
      ['a', 3],
      ['rare', 2],
    ])
    expect(topCounts(counts, 10, 3)).toEqual([
      { label: 'x', count: 5 },
      { label: 'a', count: 3 },
      { label: 'b', count: 3 },
    ])
  })
})

describe('typicalRoute', () => {
  const seq = (items: string[], weight = 1) => ({ items, weight })

  it('follows the most common next step among those who took the previous one', () => {
    const route = typicalRoute([
      seq(['Gate', 'Play', 'Show'], 4),
      seq(['Gate', 'Play', 'Tech'], 2),
      seq(['Gate', 'Tech', 'Show'], 3),
      seq(['Play'], 1),
    ])
    expect(route).toEqual([
      { step: 1, label: 'Gate', count: 9, share: 90 },
      { step: 2, label: 'Play', count: 6, share: 67 },
      { step: 3, label: 'Show', count: 4, share: 67 },
    ])
  })

  it('stops when fewer than the minimum continue', () => {
    expect(typicalRoute([seq(['A', 'B'], 2)])).toEqual([])
    expect(typicalRoute([seq(['A', 'B'], 2), seq(['A'], 1)])).toEqual([{ step: 1, label: 'A', count: 3, share: 100 }])
  })
})

describe('routeLabel', () => {
  it('cuts long routes', () => {
    expect(routeLabel(['a', 'b'])).toBe('a → b')
    expect(routeLabel(['a', 'b', 'c'], 2)).toBe('a → b → …')
  })
})

describe('stats helpers', () => {
  it('median and quantile', () => {
    expect(median([])).toBeNull()
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 2, 3])).toBe(2.5)
    expect(quantile([1, 2, 3, 4, 5], 0.9)).toBeCloseTo(4.6)
  })

  it('stop bands', () => {
    expect([1, 2, 4, 5, 9, 10, 14, 15, 40].map(stopBand)).toEqual([
      '1 booth',
      '2–4 booth',
      '2–4 booth',
      '5–9 booth',
      '5–9 booth',
      '10–14 booth',
      '10–14 booth',
      '15+ booth',
      '15+ booth',
    ])
  })
})

describe('normalizePath', () => {
  it.each([
    ['/', '/'],
    ['/arcade/', '/arcade'],
    ['/Arcade/QR', '/arcade/qr'],
    ['/competition/olimpiade-engineering-2026', '/competition/olimpiade-engineering-2026'],
    ['/feedback/itb-insight-2026-booth-feedback', '/feedback/itb-insight-2026-booth-feedback'],
    ['/arcade/3f2c9a7e-1b2d-4c5e-9f00-123456789abc', '/arcade/:id'],
    ['/rsvp/Ab3dEf9hIjKlMn0pQrStUv', '/rsvp/:token'],
    ['/rsvp/0123456789abcdef0123456789abcdef', '/rsvp/:token'],
    ['/teams/OE-ABC123', '/teams/:kode'],
    ['/order/123456', '/order/:n'],
    ['/login?next=/admin#x', '/login'],
  ])('%s -> %s', (raw, expected) => {
    expect(normalizePath(raw)).toBe(expected)
  })
})
