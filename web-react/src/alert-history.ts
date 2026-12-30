import { useState } from 'react'
import { factors, KEYS, signals, snapshotFresh, type Thresholds } from './market'
import type { Stock } from './types'

type Condition = keyof Thresholds
type Phase = 'first' | 'ongoing' | 'recovered' | 'quiet' | 'unknown'

export interface AlertTrace {
  phase: Phase
  first: string | null
  last: string | null
  recovered: string | null
  previous: { first: string; recovered: string } | null
}

export interface StockAlerts {
  code: string
  name: string
  observed: string
  conditions: Record<Condition, AlertTrace>
}

export interface AlertSnapshot {
  stocks: Stock[]
  thresholds: Thresholds
  now: number
  demo: boolean
}

interface Journal {
  snapshot: AlertSnapshot
  stocks: Stock[]
  records: Map<string, StockAlerts>
}

export type Mutes = ReadonlyMap<string, readonly Condition[]>
export interface AlertHistory {
  stocks: Stock[]
  records: ReadonlyMap<string, StockAlerts>
  mutes: Mutes
  isMuted: (code: string, condition: Condition) => boolean
  toggle: (code: string, condition?: Condition) => void
}

const EMPTY: AlertTrace = { phase: 'unknown', first: null, last: null, recovered: null, previous: null }

function advanceCondition(prior: AlertTrace, time: string, hit: boolean | null): AlertTrace {
  if (hit === null) return { ...prior, phase: 'unknown' }
  // A conflicting correction stamped with the same quote time cannot certify a transition.
  if ((hit && time === prior.recovered) || (!hit && time === prior.last)) {
    return { ...prior, phase: 'unknown' }
  }
  if (hit) {
    if (prior.first && !prior.recovered) {
      return { ...prior, phase: time === prior.first ? 'first' : 'ongoing', last: time }
    }
    const previous =
      prior.recovered && prior.first ? { first: prior.first, recovered: prior.recovered } : prior.previous
    return { phase: 'first', first: time, last: time, recovered: null, previous }
  }
  if (!prior.first) return { ...EMPTY, phase: 'quiet' }
  return { ...prior, phase: 'recovered', recovered: prior.recovered ?? time }
}

// A retry or a timer expiring the same quote must never advance an episode.
function observe(
  stock: Stock | undefined,
  prior: StockAlerts | undefined,
  previous: Thresholds | undefined,
  input: AlertSnapshot,
): StockAlerts {
  const symbol = stock ?? prior!
  const valid = stock && snapshotFresh(stock, input.now) ? stock : null
  const time = valid?.quote?.time ?? ''
  const values = valid ? factors(valid) : null
  const hits = valid ? signals(valid, input.thresholds, input.now) : []
  const sameDay = !time || time.slice(0, 10) === prior?.observed.slice(0, 10)
  function track(key: Condition): AlertTrace {
    const old =
      sameDay && previous?.[key] === input.thresholds[key] ? (prior?.conditions[key] ?? EMPTY) : EMPTY
    const hit = Number.isFinite(values?.[key]) ? hits.includes(key) : null
    return advanceCondition(old, time, hit)
  }
  return {
    code: symbol.code,
    name: symbol.name,
    observed: time || prior?.observed || '',
    conditions: {
      ratio: track('ratio'),
      rise: track('rise'),
      amplitude: track('amplitude'),
      bias: track('bias'),
    },
  }
}

function usable(stock: Stock, latest: string, now: number): Stock {
  if (!stock.quote || (stock.quote.time >= latest && snapshotFresh(stock, now))) return stock
  const { code, name, sector, bars } = stock
  return { code, name, sector, bars }
}

export function advanceAlerts(prior: Journal | null, input: AlertSnapshot): Journal {
  const { demo, now, stocks } = input
  const reset = prior?.snapshot.demo !== demo || (demo && now < prior.snapshot.now)
  const previous = reset ? null : prior
  const rows = new Map<string, StockAlerts>()
  const visible = stocks.map((stock) => {
    const old = previous?.records.get(stock.code)
    const safe = usable(stock, old?.observed ?? '', now)
    rows.set(stock.code, observe(safe, old, previous?.snapshot.thresholds, input))
    return safe
  })
  // Retain absent symbols so losing a quote cannot be mistaken for a recovery.
  previous?.records.forEach((old, code) => {
    if (!rows.has(code)) rows.set(code, observe(undefined, old, previous.snapshot.thresholds, input))
  })
  return { snapshot: input, stocks: visible, records: rows }
}

export function toggleMute(current: Mutes, code: string, condition?: Condition): Mutes {
  const next = new Map(current)
  const keys = current.get(code) ?? []
  const selected =
    condition === undefined
      ? keys.length === KEYS.length
        ? []
        : KEYS
      : keys.includes(condition)
        ? keys.filter((k) => k !== condition)
        : [...keys, condition]
  if (selected.length) next.set(code, selected)
  else next.delete(code)
  return next
}

// The desk owns one journal per market mode. Neither prices nor mutes leave this tab.
export function useAlertHistory(
  stocks: Stock[],
  thresholds: Thresholds,
  now: number,
  demo: boolean,
): AlertHistory {
  const [journal, save] = useState(() => advanceAlerts(null, { stocks, thresholds, now, demo }))
  const [mutes, setMutes] = useState<Mutes>(() => new Map())
  const prior = journal.snapshot
  if (
    prior.stocks !== stocks ||
    prior.thresholds !== thresholds ||
    !Object.is(prior.now, now) ||
    prior.demo !== demo
  ) {
    save(advanceAlerts(journal, { stocks, thresholds, now, demo }))
    if (prior.demo !== demo) setMutes(new Map())
  }
  return {
    stocks: journal.stocks,
    records: journal.records,
    mutes,
    isMuted: (code, key) => mutes.get(code)?.includes(key) ?? false,
    toggle: (code, key) => setMutes((previous) => toggleMute(previous, code, key)),
  }
}
