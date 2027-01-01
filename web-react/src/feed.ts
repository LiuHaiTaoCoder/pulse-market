import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { makeDemo } from './demo'
import { nextSnapshotCheck } from './market'
import { receiveNews } from './news-receipts'
import type { Market } from './types'

z.config({ jitless: true })
const PRICE = z.number().positive().max(1e15)
const CANDLE = z.object({ open: PRICE, high: PRICE, low: PRICE, close: PRICE, volume: PRICE })
const TIME = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/)
  .refine((x) => z.iso.date().safeParse(x.slice(0, 10)).success)
const TEXT = z.string().min(1).max(160)
function valid(c: z.infer<typeof CANDLE>): boolean {
  return c.low <= Math.min(c.open, c.close) && c.high >= Math.max(c.open, c.close)
}
export const STOCK = z.object({
  name: TEXT,
  code: TEXT,
  sector: TEXT,
  bars: z
    .array(CANDLE.extend({ date: z.iso.date() }).refine(valid))
    .min(1)
    .max(1500)
    .refine((a) => a.every((b, i) => !i || a[i - 1]!.date < b.date)),
  quote: CANDLE.extend({ time: TIME, prevClose: PRICE }).refine(valid).optional(),
})
const MARKET = z.object({
  mode: z.enum(['demo', 'live', 'archive']),
  archive: z.boolean().optional(),
  warnings: z.array(TEXT).max(20).default([]),
  stocks: z.array(STOCK).max(100),
  news: z
    .array(
      z.object({
        id: TEXT,
        time: TIME,
        title: z.string().min(1).max(5000),
        source: TEXT,
        important: z.boolean().optional(),
      }),
    )
    .max(200),
})
export const FRAME = z.object({
  code: z.number().int(),
  requestId: z.string().regex(/^[a-f0-9]{32}$/),
  data: z.unknown(),
})
export function decode(raw: unknown): Market {
  const frame = FRAME.parse(raw)
  if (frame.code !== 0) throw new Error('source')
  const { stocks, news, mode, warnings, archive } = MARKET.parse(frame.data)
  if (mode === 'demo') return makeDemo(0)
  if (mode === 'archive' && archive) return { mode, stocks: [], news: [], archive }
  if (!stocks.length || new Set(stocks.map((s) => s.code)).size !== stocks.length) throw new Error('empty')
  return {
    mode,
    ...(archive ? { archive } : {}),
    warnings,
    stocks: stocks.map(({ quote, ...s }) => (quote ? { ...s, quote } : s)),
    news: news.map((n) => ({ ...n, important: !!n.important })),
  }
}
interface Feed {
  market: Market | null
  loading: boolean
  failure: string
  requestId: string
  now: number
}
export function useFeed(): Feed & { refresh: () => void; advance: () => void; day: number } {
  const receipts = useRef(new Map<string, string>())
  const [day, setDay] = useState(() => {
    try {
      const d = Number(localStorage.getItem('pulse.sim-day'))
      return Number.isInteger(d) && d >= 0 && d <= 250 ? d : 0
    } catch {
      return 0
    }
  })
  const [serial, reload] = useState(0)
  const [feed, set] = useState<Feed>({ market: null, loading: true, failure: '', requestId: '', now: 0 })
  // Expire quotes independently of network responses and suspended background timers.
  useEffect(() => {
    if (feed.market?.mode !== 'live' || feed.failure) return
    const sync = () => {
      const now = Date.now()
      set((previous) =>
        previous.market === feed.market && previous.now !== now ? { ...previous, now } : previous,
      )
    }
    const deadline = nextSnapshotCheck(feed.market.stocks, feed.now)
    const timer =
      deadline === undefined ? undefined : window.setTimeout(sync, Math.max(0, deadline - Date.now()))
    window.addEventListener('pageshow', sync)
    window.addEventListener('focus', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pageshow', sync)
      window.removeEventListener('focus', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [feed.market, feed.failure, feed.now])
  useEffect(() => {
    let disposed = false,
      timer = 0,
      tick = 0
    const abort = new AbortController()
    function beginDemo() {
      receipts.current.clear()
      try {
        const saved = Number(localStorage.getItem('pulse.sim-resume.' + day))
        if (Number.isInteger(saved) && saved > 0 && saved <= 336) tick = saved
      } catch {
        /* Continue in memory when storage is unavailable. */
      }
      animate()
    }
    function animate() {
      if (disposed) return
      const market = makeDemo(tick++, day)
      const now = Date.parse(market.stocks[0]!.quote!.time.replace(' ', 'T') + '+08:00')
      set({ market, now, loading: false, failure: '', requestId: '' })
      if (tick <= 336) timer = window.setTimeout(animate, 5000)
    }
    async function load() {
      if (import.meta.env.DEV || location.protocol === 'file:') {
        beginDemo()
        return
      }
      let failure = 'failed',
        requestId = ''
      try {
        const res = await fetch('/api/v1/markets', {
          cache: 'no-store',
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(40000)]),
        })
        const response: unknown = await res.json()
        const receivedAt = Date.now()
        const frame = FRAME.safeParse(response)
        if (frame.success) {
          requestId = frame.data.requestId
          if (frame.data.code === 42900) failure = 'limited'
        }
        if (!res.ok) throw new Error()
        const market = decode(response)
        if (disposed) return
        if (market.mode === 'demo') {
          beginDemo()
          return
        }
        if (market.mode === 'live') market.news = receiveNews(market.news, receipts.current, receivedAt)
        else receipts.current.clear()
        set({ market, loading: false, failure: '', requestId: '', now: Date.now() })
        if (market.mode === 'archive') return
      } catch {
        if (disposed) return
        // A failed refresh must not advance the simulated calendar to wall time.
        set((prev) => ({
          ...prev,
          failure,
          requestId,
          loading: false,
          now: prev.market?.mode === 'demo' ? prev.now : Date.now(),
        }))
      }
      timer = window.setTimeout(load, 30000)
    }
    void load()
    return () => {
      disposed = true
      abort.abort()
      window.clearTimeout(timer)
    }
  }, [serial, day])
  const refresh = () => {
    set((p) => ({ ...p, loading: true }))
    reload((n) => n + 1)
  }
  const advance = () => {
    if (!feed.loading && feed.market?.mode === 'demo' && day < 250) {
      try {
        const stored = Number(localStorage.getItem('pulse.sim-day'))
        if (Number.isInteger(stored) && stored > day && stored <= 250) {
          set((p) => ({ ...p, loading: true }))
          setDay(stored)
          return
        }
        localStorage.setItem('pulse.sim-day', String(day + 1))
      } catch {
        /* Session only. */
      }
      set((p) => ({ ...p, loading: true }))
      setDay(day + 1)
    }
  }
  return { ...feed, refresh, advance, day }
}
