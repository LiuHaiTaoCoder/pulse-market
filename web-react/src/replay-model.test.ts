import { describe, expect, it } from 'vitest'
import { checkPrediction, replayFrame, startingDate } from './replay-model'
import type { Stock } from './types'

function sample(prices: number[]): Stock {
  return {
    code: 'SIM',
    name: 'Synthetic',
    sector: 'Test',
    bars: prices.map((price, i) => ({
      date: new Date(Date.UTC(2001, 0, i + 1)).toISOString().slice(0, 10),
      open: price,
      high: price + 0.25,
      low: price - 0.25,
      close: price,
      volume: (i + 1) * 100,
    })),
  }
}

describe('daily replay', () => {
  it('chooses a starting day without ranking prices and handles short histories', () => {
    expect(startingDate([])).toBe('')
    expect(startingDate(sample([4]).bars)).toBe('2001-01-01')
    expect(startingDate(sample([4, 3]).bars)).toBe('2001-01-01')
    const long = sample(Array.from({ length: 150 }, (_, i) => i + 1))
    expect(startingDate(long.bars)).toBe(long.bars[129]?.date)
  })

  it('does not silently move the date if a refresh removes it', () => {
    const one = sample([8])
    expect(replayFrame(one, '2001-01-02')).toBeUndefined()
    expect(replayFrame(sample([]), '2001-01-01')).toBeUndefined()
    const first = replayFrame(one, '2001-01-01')
    expect(first?.current.close).toBe(8)
    expect(first?.change).toBeUndefined()
    expect(first?.volumeRatio).toBeUndefined()
  })

  it('drops a same-day snapshot and ignores all changes to subsequent bars', () => {
    const stock = sample([3, 4, 5, 6, 7, 8, 9])
    const day = '2001-01-06'
    const frame = replayFrame(stock, day)
    stock.quote = {
      open: 11,
      high: 20,
      low: 11,
      close: 20,
      volume: 1234,
      prevClose: 9,
      time: day + ' 14:00:00',
    }
    stock.bars[6]!.close = 19
    stock.bars[6]!.high = 20
    expect(replayFrame(stock, day)).toEqual(frame)
    expect(frame?.stock).not.toHaveProperty('quote')
    expect(frame?.stock.bars).toHaveLength(6)
    expect(frame?.volumeRatio).toBe(2)
    expect(frame?.change).toBeCloseTo(100 / 7)
  })

  it('shows a candidate only after the reverse stroke has confirmed it', () => {
    const stock = sample([
      19, 20, 17.5, 15, 12.5, 10, 11.25, 12.5, 13.75, 15, 13.25, 11.5, 9.75, 8, 9.25, 10.5, 11.75, 13, 12, 11,
    ])
    for (const bar of stock.bars.slice(0, 18)) {
      expect(replayFrame(stock, bar.date)?.latestSignal).toBeUndefined()
    }
    const confirmed = replayFrame(stock, '2001-01-19')?.latestSignal
    expect(confirmed).toEqual({
      kind: 'B1',
      origin: '2001-01-14',
      confirmed: '2001-01-19',
      price: 7.75,
      lag: 5,
    })
    expect(replayFrame(stock, '2001-01-20')?.latestSignal).toEqual(confirmed)
  })

  it('grades only the just revealed daily bar and treats a flat close as not rising', () => {
    const stock = sample([10, 10, 11, 9])
    const guess = { from: '2001-01-01', to: '2001-01-02', up: false }
    const early = replayFrame(stock, guess.from)!
    const now = replayFrame(stock, guess.to)!
    const late = replayFrame(stock, '2001-01-03')!
    expect(checkPrediction(early, guess)).toBeUndefined()
    expect(checkPrediction(now, guess)).toBe(true)
    expect(checkPrediction(now, { ...guess, up: true })).toBe(false)
    expect(checkPrediction(late, guess)).toBeUndefined()
    expect(checkPrediction(late, { ...guess, to: late.current.date })).toBeUndefined()
    expect(checkPrediction(late, { from: guess.to, to: late.current.date, up: true })).toBe(true)
  })
})
