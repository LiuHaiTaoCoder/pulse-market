import { z } from 'zod'
import { strongest } from './insights'
import { CHANGE } from './market'
import { currentRanking } from './ranking'
import type { Stock } from './types'

const LABEL = z.string().min(1).max(160)
const PRICE = z.number().positive().max(1e15)
const ENTRY = z.strictObject({
  code: LABEL,
  name: LABEL,
  close: PRICE,
  position: z.int().min(1).max(100).nullable(),
  driver: z.enum(['momentum', 'trend', 'volumeRatio', 'volatility']).nullable(),
  effect: z.enum(['up', 'down', 'flat']),
  value: z.number().finite(),
  result: PRICE.nullable(),
  revised: z.boolean(),
})
const DAY = z
  .strictObject({
    date: z.iso.date(),
    observed: z.iso.datetime(),
    model: z.enum(['logistic', 'fallback']),
    version: z.literal('rank-v1'),
    next: z.iso.date().nullable(),
    entries: z.array(ENTRY).min(1).max(100),
  })
  .refine(
    (day) =>
      (!day.next || day.next > day.date) &&
      new Set(day.entries.map((e) => e.code)).size === day.entries.length &&
      day.entries.every(
        (e, i) =>
          (day.entries.length === 1
            ? e.position === null
            : e.position !== null && (e.position === i + 1 || e.position === day.entries[i - 1]?.position)) &&
          (e.result === null || (!!day.next && !e.revised)) &&
          (!e.revised || !!day.next) &&
          (e.driver === null) === (e.effect === 'flat'),
      ),
  )
const LEDGER = z.strictObject({
  version: z.literal(1),
  enabled: z.boolean(),
  days: z.array(DAY).refine((days) => days.every((d, i) => !i || d.date > days[i - 1]!.date)),
})
export type DailyRecord = z.infer<typeof DAY>
export type DailyEntry = z.infer<typeof ENTRY>
export type Ledger = z.infer<typeof LEDGER>
export interface CaptureInput {
  stocks: Stock[]
  now: number
  demo: boolean
  partial: boolean
}

export function readLedger(raw: string | null, demo: boolean): Ledger | null {
  if (raw === null) return { version: 1, enabled: demo, days: [] }
  try {
    const parsed = LEDGER.safeParse(JSON.parse(raw) as unknown)
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

function capture(input: CaptureInput, date: string): DailyRecord | null {
  const { stocks, now, demo, partial } = input
  // Never backfill live forecasts after a later market session may have begun.
  if (partial || (!demo && date !== new Date(now + 8 * 3600000).toISOString().slice(0, 10))) return null
  const ranking = currentRanking(stocks)
  if (!ranking.rows.length || ranking.date !== date) return null
  const byCode = new Map(stocks.map((stock) => [stock.code, stock]))
  return {
    date,
    observed: new Date(now).toISOString(),
    next: null,
    model: ranking.model,
    version: 'rank-v1',
    entries: ranking.rows.map((row) => {
      const { effect, delta } = strongest(row)
      const stock = byCode.get(row.code)!
      const hasDriver = Math.abs(delta) > 1e-8 && row.position !== null
      return {
        code: row.code,
        name: stock.name,
        position: row.position,
        close: stock.bars.at(-1)!.close,
        driver: hasDriver ? effect : null,
        value: hasDriver ? row[effect] : 0,
        effect: !hasDriver ? 'flat' : delta > 0 ? 'up' : 'down',
        result: null,
        revised: false,
      }
    }),
  }
}

function settle(
  day: DailyRecord,
  dates: string[],
  prices: Map<string, Map<string, number>>,
  partial: boolean,
): DailyRecord {
  // Pin the first following pool session, even when an individual ticker is missing.
  const next = day.next ?? (dates.includes(day.date) ? dates.find((d) => d > day.date) : undefined)
  if (!next) return day
  // A partial response spanning multiple days could skip an earlier session.
  if (partial && !day.next && Date.parse(next) - Date.parse(day.date) > 86400000) return day
  let changed = day.next !== next
  const entries = day.entries.map((entry) => {
    if (entry.result !== null) return entry
    const series = prices.get(entry.code)
    const anchor = series?.get(day.date)
    const result = series?.get(next)
    if (anchor === undefined || result === undefined) return entry
    if (anchor !== entry.close) {
      if (entry.revised) return entry
      changed = true
      return { ...entry, revised: true }
    }
    changed = true
    return { ...entry, result, revised: false }
  })
  return changed ? { ...day, next, entries } : day
}

export function updateLedger(ledger: Ledger, input: CaptureInput): Ledger {
  if (!ledger.enabled || !Number.isFinite(input.now)) return ledger
  const { stocks } = input
  const latest = stocks
    .map((s) => s.bars.at(-1)?.date ?? '')
    .sort()
    .at(-1)
  if (!latest) return ledger
  if (!input.demo && Date.parse(latest + 'T15:00:00+08:00') > input.now) return ledger
  const previous = ledger.days.at(-1)
  const fresh = !previous || latest > previous.date ? capture(input, latest) : null
  let changed = false
  let dates: string[] | undefined
  let prices: Map<string, Map<string, number>> | undefined
  const days = ledger.days.map((day) => {
    if (day.date >= latest || day.entries.every((entry) => entry.result !== null)) return day
    dates ??= [...new Set(stocks.flatMap((s) => s.bars.map((bar) => bar.date)))].sort()
    prices ??= new Map(stocks.map((s) => [s.code, new Map(s.bars.map((b) => [b.date, b.close]))]))
    const settled = settle(day, dates, prices, input.partial)
    if (settled !== day) changed = true
    return settled
  })
  if (fresh) days.push(fresh)
  return changed || fresh ? { ...ledger, days } : ledger
}

export function availableRecords(days: DailyRecord[], asOf: string): DailyRecord[] {
  return days
    .filter((d) => d.date <= asOf)
    .map((day) =>
      day.next && day.next > asOf
        ? { ...day, next: null, entries: day.entries.map((e) => ({ ...e, result: null, revised: false })) }
        : day,
    )
}
export function matchChange(entry: DailyEntry): number | null {
  return entry.result === null ? null : CHANGE(entry.result, entry.close)
}

export function summarizeDay(day: DailyRecord) {
  const top = day.entries.slice(0, 3)
  const changes = top.map(matchChange).filter((v) => v !== null)
  const pool = day.entries.map(matchChange).filter((v) => v !== null)
  const mean = (values: number[]) =>
    values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null
  const checked = changes.length
  const up = changes.filter((v) => v > 0).length
  const down = changes.filter((v) => v < 0).length
  const average = mean(changes)
  const baseline = mean(pool)
  const complete = pool.length === day.entries.length
  return {
    top,
    checked,
    up,
    down,
    flat: checked - up - down,
    pending: top.length - checked,
    rate: checked ? (100 * up) / checked : null,
    average,
    baseline,
    poolCount: pool.length,
    difference:
      complete && day.entries.length > top.length && average !== null && baseline !== null
        ? average - baseline
        : null,
  }
}
