import { describe, expect, it } from 'vitest'
import { decode } from './feed'
import { highlightedText } from './news-rules'
import {
  DEFAULTS,
  asOf,
  classify,
  deduplicate,
  elapsed,
  factors,
  latest,
  newsKey,
  nextSnapshotCheck,
  visibleStocks,
  compareWatchRows,
  pastBars,
  signals,
  snapshotFresh,
} from './market'
import type { Bar, News, Quote, Stock } from './types'

const TIME = '2026-03-23 11:30:00'
const NOW = Date.parse('2026-03-23T03:30:00Z')
const QUOTE: Quote = {
  time: TIME,
  open: 101,
  high: 104,
  low: 98,
  close: 102.5,
  prevClose: 100,
  volume: 150,
}
const NEWS: News = { id: 'a', time: TIME, title: '模拟企业召开会议', source: 'synthetic' }

function stock(): Stock {
  const bars: Bar[] = Array.from({ length: 20 }, (_, i) => ({
    date: '2026-03-' + String(i + 1).padStart(2, '0'),
    open: 100,
    high: 102,
    low: 98,
    close: 100,
    volume: i >= 15 ? 200 : 1000,
  }))
  return { code: 'SIM', name: 'Synthetic', sector: 'Mock', quote: { ...QUOTE }, bars }
}

describe('intraday factors', () => {
  it.each([
    ['09:20:00', 0],
    ['09:30:00', 0],
    ['10:30:00', 0.25],
    ['11:30:00', 0.5],
    ['12:30:00', 0.5],
    ['13:00:00', 0.5],
    ['14:00:00', 0.75],
    ['15:00:00', 1],
    ['15:15:00', 1],
  ] as const)('excludes the lunch break at %s', (time, expected) => {
    expect(elapsed('2026-03-23 ' + time)).toBe(expected)
  })

  it('uses the last five completed volumes and nineteen completed closes plus the latest price', () => {
    const s = stock()
    s.bars[0]!.close = 99
    s.bars.push({ date: '2026-03-23', open: 100, high: 105, low: 97, close: 104, volume: 500 })
    expect(pastBars(s)).toHaveLength(20)
    const values = factors(s)
    expect(values.ratio).toBe(1.5)
    expect(values.rise).toBeCloseTo(2.5)
    expect(values.amplitude).toBe(6)
    expect(values.bias).toBeCloseTo(100 * (102.5 / ((1900 + 102.5) / 20) - 1))
  })

  it('does not trigger unavailable factors at the open or with short history', () => {
    const s = stock()
    s.quote!.time = '2026-03-23 09:30:00'
    expect(factors(s).ratio).toBeNaN()
    s.quote!.time = TIME
    s.bars = s.bars.slice(-4)
    const values = factors(s)
    expect(values.ratio).toBeNaN()
    expect(values.bias).toBeNaN()
    expect(signals(s, DEFAULTS, NOW)).toEqual(['amplitude'])
  })

  it('includes exact threshold hits and compares both gain and loss in absolute terms', () => {
    const s = stock()
    const thresholds = { ratio: 1.5, rise: 2.5, amplitude: 6, bias: 3 }
    expect(signals(s, thresholds, NOW)).toEqual(['ratio', 'rise', 'amplitude'])
    s.quote = { ...QUOTE, close: 96, low: 96 }
    expect(signals(s, thresholds, NOW)).toContain('rise')
    expect(signals(s, thresholds, NOW)).toContain('bias')
    expect(signals(s, { ...thresholds, rise: 4.01 }, NOW)).not.toContain('rise')
  })
})

describe('snapshot freshness and close-only replay', () => {
  it('moves the wake-up deadline forward as different quotes expire', () => {
    const a = stock(),
      b = stock()
    b.quote!.time = '2026-03-23 11:29:30'
    const pool = [a, b]
    expect(nextSnapshotCheck(pool, NOW)).toBe(NOW + 150001)
    expect(nextSnapshotCheck(pool, NOW + 150001)).toBe(NOW + 180001)
    expect(nextSnapshotCheck(pool, NOW + 180001)).toBeUndefined()
    expect(nextSnapshotCheck([a], NOW - 1000)).toBe(NOW)
    expect(visibleStocks(pool, NOW + 150001).map((s) => !!s.quote)).toEqual([true, false])
    expect(visibleStocks(pool, Infinity).every((s) => !s.quote)).toBe(true)
    expect(pool[1]!.quote).toBeDefined()
  })

  it('keeps snapshots ahead of historical prices in both directions and missing changes last', () => {
    const s = stock()
    const historical = visibleStocks([s], Infinity)[0]!
    const older = { ...historical, bars: s.bars.slice(0, -1) }
    for (const order of [-1, 0, 1]) {
      const rows = [
        { s: older, move: 4 },
        { s: historical, move: NaN },
        { s, move: -3 },
        { s: historical, move: 1 },
      ]
      rows.sort((a, b) => compareWatchRows(a, b, order))
      expect(rows.map((r) => r.move)).toEqual([-3, 1, NaN, 4])
    }
  })

  it('never turns the first historical close into a flat day with a known amplitude', () => {
    const s = stock()
    delete s.quote
    s.bars = s.bars.slice(-1)
    expect(latest(s).close).toBe(100)
    expect(factors(s).rise).toBeNaN()
    expect(factors(s).amplitude).toBeNaN()
  })

  it('uses China time with a one-minute clock skew allowance and three-minute expiry', () => {
    const s = stock()
    expect(snapshotFresh(s, NOW - 60001)).toBe(false)
    expect(snapshotFresh(s, NOW - 60000)).toBe(true)
    expect(snapshotFresh(s, NOW + 180000)).toBe(true)
    expect(snapshotFresh(s, NOW + 180001)).toBe(false)
    expect(signals(s, DEFAULTS, NOW + 180001)).toEqual([])
  })

  it('falls back to the last close without triggering alerts for a missing or older quote', () => {
    const s = stock()
    s.bars.at(-2)!.close = 99
    s.quote!.time = '2026-03-19 11:30:00'
    expect(latest(s)).toMatchObject({ time: '2026-03-20', prevClose: 99, close: 100 })
    expect(snapshotFresh(s, Date.parse('2026-03-19T03:30:00Z'))).toBe(false)
    delete s.quote
    expect(signals(s, DEFAULTS, NOW)).toEqual([])
    expect(factors(s).ratio).toBeCloseTo(200 / 360)
  })

  it('cuts off future closes and quotes and omits stocks missing the selected session', () => {
    const s = stock()
    const missing = { ...s, code: 'missing', bars: s.bars.filter((b) => b.date !== '2026-03-18') }
    const replay = asOf([s, missing], '2026-03-18')
    expect(replay.map((row) => row.code)).toEqual(['SIM'])
    expect(replay[0]!.bars).toHaveLength(18)
    expect(replay[0]!.quote).toBeUndefined()
    expect(s.bars).toHaveLength(20)
    expect(s.quote).toEqual(QUOTE)
  })
})

describe('flash classification', () => {
  it('retains an earlier importance flag and never merges changed decimal values', () => {
    const base = { ...NEWS, title: '模拟增长1.5%', important: true }
    const rows = deduplicate([
      base,
      { ...base, id: 'later', time: '2026-03-23 23:00:00', important: false },
      { ...base, id: 'integer', title: '模拟增长15%' },
    ])
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ id: 'later', major: true })
  })
  it('keeps severity separate from direction and handles conflicting or disputed headlines', () => {
    expect(classify({ ...NEWS, important: true })).toMatchObject({ major: true, direction: 'neutral' })
    expect(classify({ ...NEWS, title: '模拟企业中标' })).toMatchObject({ major: false, direction: 'good' })
    expect(classify({ ...NEWS, title: '模拟企业预亏' })).toMatchObject({ major: true, direction: 'bad' })
    expect(classify({ ...NEWS, title: '营收增长，利润下滑' }).direction).toBe('pending')
    expect(classify({ ...NEWS, title: '否认减持传闻' }).direction).toBe('pending')
  })

  it('lists the exact evidence once per category in headline order', () => {
    const item = { ...NEWS, title: '模拟公司否认重大回购传闻，回购与预亏公告均不实' }
    expect(classify(item)).toMatchObject({
      direction: 'pending',
      major: true,
      sources: [item],
      evidence: {
        positive: ['回购'],
        negative: ['预亏'],
        importance: ['重大', '预亏'],
        rumor: ['传闻'],
        negation: ['否认', '不实'],
      },
    })
  })

  it.each([
    ['网传模拟公司将获批', 'rumor'],
    ['据传模拟公司可能减持', 'rumor'],
    ['模拟企业收购传言', 'rumor'],
    ['模拟产品未获批', 'negation'],
    ['模拟公司尚未签署协议', 'negation'],
    ['模拟企业并无减持计划', 'negation'],
    ['模拟企业没有回购股份', 'negation'],
    ['模拟企业营收负增长', 'negation'],
    ['模拟企业同比增长 -5%', 'negation'],
    ['传公司将回购股份', 'rumor'],
    ['模拟公司澄清董事不会增持', 'negation'],
    ['模拟公司取消回购计划', 'negation'],
    ['模拟项目中标消息未经证实', 'negation'],
  ] as const)('holds disputed wording for verification in %s', (title, reason) => {
    const flash = classify({ ...NEWS, title })
    expect(flash.direction).toBe('pending')
    expect(flash.evidence[reason].length).toBeGreaterThan(0)
    for (const word of Object.values(flash.evidence).flat()) expect(title).toContain(word)
  })

  it('distinguishes mixed signals, unclassified news and incidental characters', () => {
    expect(classify({ ...NEWS, title: '模拟公司预增，但股东减持' }).direction).toBe('pending')
    expect(classify({ ...NEWS, title: '模拟公司收入上升，利润下降' }).direction).toBe('pending')
    expect(classify({ ...NEWS, title: '模拟公司营收负增长' }).evidence.positive).toEqual([])
    expect(classify({ ...NEWS, title: '模拟公司未来三年计划投产无人机' }).direction).toBe('good')
    expect(classify({ ...NEWS, title: '模拟公司订单不断增长' }).direction).toBe('good')
    expect(classify(NEWS)).toMatchObject({ major: false, direction: 'neutral' })
  })

  it('marks overlapping rules once, preserves adjacent hits and leaves plain text intact', () => {
    expect(highlightedText(NEWS.title)).toEqual([{ start: 0, text: NEWS.title, marked: false }])
    const title = '📰<公司>不断增长，重大预增传闻不可信，未来未中标。'
    const parts = highlightedText(title)
    expect(parts.map((part) => part.text).join('')).toBe(title)
    expect(parts.filter((part) => part.marked).map((part) => part.text)).toEqual([
      '增长',
      '重大',
      '预增',
      '传闻',
      '不',
      '未',
      '中标',
    ])
    for (const { start, text } of parts) expect(title.slice(start, start + text.length)).toBe(text)
  })

  it('keeps original source flags and timestamps when merging equivalent headlines', () => {
    const first = { ...NEWS, receivedAt: '2026-03-23 11:31:00', important: true }
    const latest = {
      ...NEWS,
      source: 'mock-b',
      title: '模拟企业，召开会议。',
      time: '2026-03-23 13:30:00',
      receivedAt: '2026-03-23 13:30:10',
      important: false,
    }
    const yesterday = { ...NEWS, time: '2026-03-22 18:00:00' }
    const rows = deduplicate([first, yesterday, latest])
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ ...latest, sources: [latest, first], major: true })
    expect(rows[0]!.evidence.importance).toEqual([])
    expect(rows[1]).toMatchObject({ ...yesterday, sources: [yesterday], major: false })
    expect(newsKey(first)).toBe(newsKey(latest))
    expect(newsKey(first)).not.toBe(newsKey(yesterday))
    expect(latest.important).toBe(false)
  })

  it('counts repeated copies once while preserving importance and independent publishers', () => {
    const flagged = { ...NEWS, important: true }
    const other = { ...NEWS, source: 'mock-b' }
    const correction = { ...NEWS, title: '模拟企业延期召开会议' }
    const rows = deduplicate([NEWS, other, flagged, NEWS, correction])
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({ major: true, sources: [flagged, other] })
    expect(rows[1]).toMatchObject({ major: false, sources: [correction] })
  })

  it('keeps the latest punctuated duplicate and sorts by publication time', () => {
    const rows = [
      NEWS,
      { ...NEWS, id: 'b', title: '模拟企业中标', time: '2026-03-23 12:00:00' },
      { ...NEWS, id: 'c', title: '模拟企业， 召开会议。', time: '2026-03-23 12:05:00' },
    ]
    expect(deduplicate(rows).map((row) => row.id)).toEqual(['c', 'b'])
    expect(rows[0]).toBe(NEWS)
  })
})

describe('market response boundary', () => {
  const data = { mode: 'live', stocks: [stock()], news: [NEWS] }
  const frame = { code: 0, requestId: 'a'.repeat(32), data }

  it('normalizes missing optional fields and only starts synthetic playback in demo mode', () => {
    expect(decode(frame)).toEqual({ ...data, warnings: [], news: [{ ...NEWS, important: false }] })
    const demo = decode({ ...frame, data: { mode: 'demo', stocks: [], news: [] } })
    expect(demo.mode).toBe('demo')
    expect(demo.stocks.length).toBeGreaterThan(0)
  })

  it('rejects invalid envelopes, service errors, empty live pools and duplicate tickers', () => {
    expect(() => decode({ ...frame, requestId: 'bad' })).toThrow()
    expect(() => decode({ ...frame, code: 42900 })).toThrow()
    expect(() => decode({ ...frame, data: { ...data, stocks: [] } })).toThrow()
    expect(() => decode({ ...frame, data: { ...data, stocks: [stock(), stock()] } })).toThrow()
  })

  it('rejects non-increasing bars, inconsistent high/low and impossible timestamps', () => {
    const s = stock()
    const parse = (row: Stock) => decode({ ...frame, data: { ...data, stocks: [row] } })
    expect(() => parse({ ...s, bars: [...s.bars].reverse() })).toThrow()
    expect(() => parse({ ...s, bars: [...s.bars, s.bars.at(-1)!] })).toThrow()
    expect(() => parse({ ...s, quote: { ...QUOTE, high: 101 } })).toThrow()
    expect(() => parse({ ...s, quote: { ...QUOTE, prevClose: 0 } })).toThrow()
    expect(() => parse({ ...s, quote: { ...QUOTE, time: '2026-02-30 10:15:00' } })).toThrow()
    const news = [{ ...NEWS, time: '2026-03-23 24:00:00' }]
    expect(() => decode({ ...frame, data: { ...data, news } })).toThrow()
  })
})
