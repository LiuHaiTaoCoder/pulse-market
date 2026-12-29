import { describe, expect, it } from 'vitest'
import { rankStocks } from './ranking'
import type { Bar, Stock } from './types'

function stock(code: string, count: number, price: (i: number) => number): Stock {
  const bars: Bar[] = Array.from({ length: count }, (_, i) => {
    const close = price(i)
    return {
      date: new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10),
      open: close,
      high: close,
      low: close,
      close,
      volume: 1000 + i * 10,
    }
  })
  return { code, name: code, sector: 'simulated', bars }
}

function panel(count: number): Stock[] {
  return Array.from({ length: 6 }, (_, j) =>
    stock('S' + j, count, (i) => 50 + 4 * Math.sin(0.24 * i + j) + Math.cos(i * (j + 1))),
  )
}

describe('close-to-close ranking', () => {
  it('separates a positive overnight gap from a negative intraday move', () => {
    const data = ['A', 'B', 'C'].map((code) => stock(code, 50, (i) => 100 + i))
    for (const s of data) for (const b of s.bars) b.high = b.open = b.close * 1.05
    const { validation: v } = rankStocks(data)
    expect(v.topReturn).toBeGreaterThan(0)
    expect(v.topIntraday).toBeCloseTo((-100 * 5) / 105)
    expect(v.baseIntraday).toBeCloseTo(v.topIntraday)
  })
  it('handles missing history, zero volume, and a single eligible symbol', () => {
    expect(rankStocks([])).toMatchObject({ date: '', rows: [], validation: { samples: 0 } })
    const inactive = stock('inactive', 20, () => 10)
    inactive.bars[19]!.volume = 0
    const valid = stock('eligible', 20, (i) => 10 + i)
    const result = rankStocks([stock('short', 19, () => 5), inactive, valid])
    expect(result.model).toBe('fallback')
    expect(result.rows).toHaveLength(1)
    const row = result.rows[0]!
    expect(row).toMatchObject({ code: 'eligible', score: 50, position: null })
    expect(row.momentum).toBeCloseTo(100 * (29 / 24 - 1))
    expect(row.trend).toBeCloseTo(100 * (29 / 19.5 - 1))
    expect(row.volumeRatio).toBeCloseTo(1190 / 1160)
  })

  it('treats flat closes as misses and equal scores as ties', () => {
    const result = rankStocks(['C', 'B', 'A'].map((code) => stock(code, 100, () => 50)))
    expect(result.model).toBe('fallback')
    expect(result.rows.map((row) => [row.code, row.score])).toEqual([
      ['A', 50],
      ['B', 50],
      ['C', 50],
    ])
    expect(result.validation).toMatchObject({ days: 20, samples: 60, hits: 0, baseRate: 0 })
    expect(result.rows.map((row) => row.position)).toEqual([1, 1, 1])
  })

  it('keeps competition ranks across the three-candidate cut and breaks ties by code', () => {
    const { rows } = rankStocks([
      stock('A', 20, (i) => 10 + i),
      ...['D', 'C', 'B'].map((code) => stock(code, 20, () => 50)),
      stock('E', 20, (i) => 50 - i),
    ])
    expect(rows.map(({ code, position }) => [code, position])).toEqual([
      ['A', 1],
      ['B', 2],
      ['C', 2],
      ['D', 2],
      ['E', 5],
    ])
    expect(rows.slice(0, 3).map((row) => row.code)).toEqual(['A', 'B', 'C'])
  })

  it('learns opposite synthetic trends and limits the training window', () => {
    const result = rankStocks([
      stock('fall', 300, (i) => 100 * 0.99 ** i),
      stock('rise', 300, (i) => 100 * 1.01 ** i),
    ])
    expect(result.model).toBe('logistic')
    expect(result.trainingSamples).toBe(240)
    expect(result.rows.map((row) => [row.code, row.score])).toEqual([
      ['rise', 100],
      ['fall', 0],
    ])
    expect(result.validation.samples).toBe(0)
  })

  it('ignores intraday snapshots and history outside the rolling window', () => {
    const stocks = panel(220)
    const initial = rankStocks(stocks)
    stocks[0]!.quote = {
      time: '2025-08-09 10:30:00',
      open: 49,
      high: 60,
      low: 45,
      close: 59,
      volume: 2000,
      prevClose: 48,
    }
    expect(rankStocks(stocks)).toEqual(initial)
    const recent = stocks.map((item) => ({ ...item, bars: item.bars.slice(-160) }))
    expect(rankStocks(recent)).toEqual(initial)
  })

  it('matches 20 independent end-of-day replays with the future physically removed', () => {
    const stocks = panel(102)
    const validation = rankStocks(stocks).validation
    let hits = 0
    let baseHits = 0
    let topSum = 0
    let baseSum = 0
    for (let end = 82; end < 102; end++) {
      const prefix = stocks.map((item) => ({ ...item, bars: item.bars.slice(0, end) }))
      const { rows } = rankStocks(prefix)
      const picks = new Set(rows.slice(0, 3).map((item) => item.code))
      for (const item of stocks) {
        const change = 100 * (item.bars[end]!.close / item.bars[end - 1]!.close - 1)
        baseHits += Number(change > 0)
        baseSum += change
        if (picks.has(item.code)) {
          hits += Number(change > 0)
          topSum += change
        }
      }
    }
    expect(validation).toMatchObject({ days: 20, samples: 60, hits, baseSamples: 120 })
    expect(validation.baseRate).toBeCloseTo((100 * baseHits) / 120)
    expect(validation.topReturn).toBeCloseTo(topSum / 60)
    expect(validation.baseReturn).toBeCloseTo(baseSum / 120)
  })

  it('drops an incomplete evaluation day without promoting a substitute symbol', () => {
    const stocks = panel(100)
    const { rows } = rankStocks(stocks.map((item) => ({ ...item, bars: item.bars.slice(0, -1) })))
    const winner = stocks.find((item) => item.code === rows[0]!.code)!
    winner.bars.pop()
    const result = rankStocks(stocks)
    expect(result.validation).toMatchObject({ days: 19, samples: 57, skippedDays: 1 })
    expect(result.rows.map((row) => row.code)).not.toContain(winner.code)
  })

  it('does not treat a multi-session gap as a next-session return', () => {
    const stocks = panel(100)
    stocks[0]!.bars.splice(95, 1)
    const result = rankStocks(stocks)
    expect(result.validation).toMatchObject({ days: 19, skippedDays: 1, baseSamples: 110 })
    expect(result.rows).toHaveLength(5)
    expect(result.trainingSamples).toBe(6 * (100 - 20) - 5)
  })
})
