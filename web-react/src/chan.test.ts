import { describe, expect, it } from 'vitest'
import { analyzeChan } from './chan'
import type { Bar } from './types'

function daily(price: number, index: number): Bar {
  return {
    date: new Date(Date.UTC(2000, 0, index + 1)).toISOString().slice(0, 10),
    open: price,
    close: price,
    high: price + 0.25,
    low: price - 0.25,
    volume: 10,
  }
}

// Place each alternating extreme four bars apart. The final one stays tentative.
function wave(first: number, second: number, ...rest: number[]): Bar[] {
  const points = [first + Math.sign(second - first), first]
  let start = first
  for (const end of [second, ...rest]) {
    for (let i = 1; i <= 4; i++) points.push(start + ((end - start) * i) / 4)
    start = end
  }
  points.push(start + Math.sign((points.at(-2) ?? start) - start))
  return points.map(daily)
}

function mirror(bars: readonly Bar[]): Bar[] {
  return bars.map(({ high, low, open, close, ...bar }) => ({
    ...bar,
    open: 40 - open,
    close: 40 - close,
    high: 40 - low,
    low: 40 - high,
  }))
}

describe('confirmed strokes', () => {
  it('leaves insufficient, flat, monotone and closely spaced ranges empty', () => {
    for (const prices of [[], [1], [1, 2], [2, 2, 2, 2], [7, 6, 5, 4], [2, 6, 4, 3, 1, 3]]) {
      expect(analyzeChan(prices.map(daily))).toEqual({ pivots: [], zones: [], signals: [] })
    }
  })

  it('retains the original extreme index and counts a contained range only once', () => {
    const bars = [2, 5, 4.875, 4, 3, 2, 1, 2].map(daily)
    bars[2] = { ...daily(4.875, 2), high: 5, low: 4.8 }
    expect(analyzeChan(bars).pivots).toEqual([{ kind: 'high', price: 5.25, index: 1, confirmedAt: 7 }])
    expect(analyzeChan(mirror(bars)).pivots).toEqual([
      { kind: 'low', price: 34.75, index: 1, confirmedAt: 7 },
    ])
    bars.splice(3, 1)
    expect(analyzeChan(bars).pivots).toEqual([])
  })

  it('extends a pending endpoint and waits for a qualifying opposite fractal', () => {
    const bars = [3, 10, 9, 11, 9, 7, 5, 3, 5].map(daily)
    expect(analyzeChan(bars.slice(0, -1)).pivots).toEqual([])
    expect(analyzeChan(bars).pivots).toEqual([{ kind: 'high', price: 11.25, index: 3, confirmedAt: 8 }])
  })

  it('tracks the new extreme of an engulfing bar without losing the original bar offset', () => {
    const bars = [2, 5, 5, 4, 3, 2, 1, 2].map(daily)
    bars[2] = { ...daily(5, 2), low: 4, high: 6 }
    expect(analyzeChan(bars).pivots).toEqual([{ kind: 'high', price: 6, index: 2, confirmedAt: 7 }])
    expect(analyzeChan(mirror(bars)).pivots).toEqual([{ kind: 'low', price: 34, index: 2, confirmedAt: 7 }])
  })
})

describe('zones and signal timing', () => {
  it('requires slowing new extremes and a successful first retest', () => {
    const bars = wave(20, 10, 15, 8, 13, 9, 12)
    expect(analyzeChan(bars).signals).toEqual([
      { kind: 'B1', price: 7.75, index: 13, confirmedAt: 18 },
      { kind: 'B2', price: 8.75, index: 21, confirmedAt: 26 },
    ])
    expect(analyzeChan(mirror(bars)).signals.map((point) => point.kind)).toEqual(['S1', 'S2'])
    expect(analyzeChan(wave(20, 10, 19, 8, 13)).signals).toEqual([])
    expect(analyzeChan(wave(20, 10, 15, 8, 13, 7, 12)).signals.some((s) => s.kind === 'B2')).toBe(false)
  })

  it('uses the original three-stroke intersection and excludes a boundary touch', () => {
    const bars = wave(10, 20, 12, 18, 13, 25, 21, 24)
    expect(analyzeChan(bars.slice(0, 18)).zones).toEqual([])
    expect(analyzeChan(bars.slice(0, 19)).zones).toEqual([{ start: 1, end: 13, low: 11.75, high: 18.25 }])
    expect(analyzeChan(bars).zones).toEqual([{ start: 1, end: 21, low: 11.75, high: 18.25 }])
    expect(analyzeChan(bars).signals).toContainEqual({ kind: 'B3', price: 20.75, index: 25, confirmedAt: 30 })
    expect(analyzeChan(mirror(bars)).signals.at(-1)?.kind).toBe('S3')
    const touched = analyzeChan(wave(10, 20, 12, 18, 13, 25, 18.5, 24))
    expect(touched.signals.some((s) => s.kind === 'B3')).toBe(false)
    expect(touched.zones.at(-1)?.end).toBe(25)
  })

  it('never backfills a pivot or signal when more daily bars arrive', () => {
    const bars = wave(20, 10, 15, 8, 13, 9, 22, 19, 28, 23, 26, 17, 21, 15, 18, 12, 17)
    const final = analyzeChan(bars)
    expect(new Set(final.signals.map((s) => s.kind))).toEqual(new Set(['B1', 'B2', 'B3', 'S1', 'S2', 'S3']))
    for (let size = 0; size <= bars.length; size++) {
      const result = analyzeChan(bars.slice(0, size))
      expect(result.pivots).toEqual(final.pivots.filter((p) => p.confirmedAt < size))
      expect(result.signals).toEqual(final.signals.filter((p) => p.confirmedAt < size))
    }
  })
})
