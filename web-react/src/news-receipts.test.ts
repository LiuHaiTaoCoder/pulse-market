import { describe, expect, it } from 'vitest'
import { makeDemo } from './demo'
import { receiveNews } from './news-receipts'
import type { News } from './types'

const NOW = Date.parse('2026-12-28T15:59:59Z')
const STORY: News = { id: 'same', time: '2026-12-28 14:00:00', source: 'Synthetic A', title: 'Sample' }

describe('news receipt times', () => {
  it('retains the first local receipt across gaps and importance changes without trusting external metadata', () => {
    const receipts = new Map<string, string>()
    const input = { ...STORY, receivedAt: 'untrusted' }
    const [first] = receiveNews([input], receipts, NOW)
    expect(first?.receivedAt).toBe('2026-12-28 23:59:59')
    expect(input.receivedAt).toBe('untrusted')
    receiveNews([], receipts, NOW + 500)
    const [again] = receiveNews([{ ...STORY, important: true }], receipts, NOW + 1000)
    expect(again).toEqual({ ...first, important: true })
  })

  it('separates sources, releases, corrected titles and independent tabs even with reused IDs', () => {
    const receipts = new Map<string, string>()
    receiveNews([STORY], receipts, NOW)
    const others = [
      { ...STORY, source: 'Synthetic B' },
      { ...STORY, time: '2026-12-28 14:20:00' },
      { ...STORY, title: 'Corrected' },
    ]
    const next = receiveNews(others, receipts, NOW + 1000)
    expect(next.every((item) => item.receivedAt === '2026-12-29 00:00:00')).toBe(true)
    expect(receiveNews([STORY], new Map(), NOW + 1000)[0]?.receivedAt).toBe('2026-12-29 00:00:00')
  })

  it('bounds memory, retaining frequently seen records', () => {
    const receipts = new Map<string, string>()
    for (let i = 0; i < 500; i++) receiveNews([STORY, { ...STORY, id: String(i) }], receipts, NOW + i * 1000)
    expect(receipts.size).toBe(400)
    expect(receiveNews([STORY], receipts, NOW + 600000)[0]?.receivedAt).toBe('2026-12-28 23:59:59')
  })

  it('uses the synthetic timeline for both historical and newly arriving headlines', () => {
    const start = makeDemo(0)
    expect(start.news.every((n) => n.receivedAt === '2026-12-28 14:32:00')).toBe(true)
    expect(makeDemo(8).news[0]?.receivedAt).toBe('2026-12-28 14:32:40')
    expect(makeDemo(336, 1).news.every((n) => n.receivedAt === n.time)).toBe(true)
  })
})
