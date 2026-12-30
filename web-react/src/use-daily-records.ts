import { useCallback, useEffect, useMemo, useState } from 'react'
import { availableRecords, readLedger, updateLedger, type DailyRecord, type Ledger } from './daily-records'
import type { Market } from './types'

type Problem = 'corrupt' | 'storage' | 'full' | 'busy'
interface Snapshot {
  ledger: Ledger
  problem: Problem | null
}
export interface RecordFeed {
  days: DailyRecord[]
  enabled: boolean
  problem: Problem | null
  paused: boolean
  partial: boolean
  toggle: () => void
  retry: () => void
}

function load(key: string, demo: boolean): Snapshot {
  const blank: Ledger = { version: 1, enabled: false, days: [] }
  try {
    const ledger = readLedger(localStorage.getItem(key), demo)
    return ledger ? { ledger, problem: null } : { ledger: blank, problem: 'corrupt' }
  } catch {
    return { ledger: blank, problem: 'storage' }
  }
}

export function useDailyRecords(market: Market, now: number, failed: boolean): RecordFeed {
  const demo = market.mode === 'demo'
  const key = 'pulse.daily.v1.' + (demo ? 'demo' : 'live')
  const [state, set] = useState(() => load(key, demo))
  const [attempt, retry] = useState(0)
  const paused = failed || !!market.warnings?.includes('history_offline')
  const partial = !!market.warnings?.includes('history_partial')
  const asOf =
    market.stocks
      .map((s) => s.bars.at(-1)?.date ?? '')
      .sort()
      .at(-1) ?? ''
  const days = useMemo(
    () => (demo ? availableRecords(state.ledger.days, asOf) : state.ledger.days),
    [demo, asOf, state.ledger.days],
  )
  // Skip rereading and validating the full history on every intraday tick.
  const needsUpdate = useMemo(
    () =>
      (state.ledger.days.at(-1)?.date ?? '') < asOf ||
      state.ledger.days.some((d) => d.date < asOf && d.entries.some((entry) => entry.result === null)),
    [state.ledger.days, asOf],
  )
  const sync = useCallback(
    (enabled?: boolean, signal?: AbortSignal) => {
      const write = () => {
        if (signal?.aborted) return
        let raw: string | null
        try {
          raw = localStorage.getItem(key)
        } catch {
          set((prev) => ({ ...prev, problem: 'storage' }))
          return
        }
        const stored = readLedger(raw, demo)
        if (!stored) {
          set((prev) => ({ ...prev, problem: 'corrupt' }))
          return
        }
        const current = enabled === undefined ? stored : { ...stored, enabled }
        const next = paused ? current : updateLedger(current, { demo, stocks: market.stocks, now, partial })
        if (next !== stored) {
          try {
            const encoded = JSON.stringify(next)
            if (localStorage.getItem(key) !== raw) {
              set((prev) => ({ ...prev, problem: 'busy' }))
              return
            }
            localStorage.setItem(key, encoded)
          } catch {
            set({ ledger: stored, problem: 'full' })
            return
          }
        }
        set({ ledger: next, problem: null })
      }
      if (navigator.locks) {
        void navigator.locks.request(key, write).catch(() => {
          if (!signal?.aborted) set((prev) => ({ ...prev, problem: 'busy' }))
        })
      } else write()
    },
    [key, demo, market.stocks, now, partial, paused],
  )
  useEffect(() => {
    const abort = new AbortController()
    const reload = (event: StorageEvent) => {
      if (event.key === key || event.key === null) set(load(key, demo))
    }
    window.addEventListener('storage', reload)
    if (needsUpdate && state.ledger.enabled && !paused && !state.problem) sync(undefined, abort.signal)
    return () => {
      abort.abort()
      window.removeEventListener('storage', reload)
    }
  }, [key, demo, state.ledger.enabled, state.problem, paused, attempt, sync, needsUpdate])
  return {
    days,
    enabled: state.ledger.enabled,
    problem: state.problem,
    paused,
    partial,
    toggle: () => sync(!state.ledger.enabled),
    retry: () => {
      set(load(key, demo))
      retry((n) => n + 1)
    },
  }
}
