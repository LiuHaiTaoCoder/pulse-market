import { z } from 'zod'
import { snapshotFresh } from './market'
import type { Stock } from './types'

// Money is always integer fen, including prices, fees, P&L and the loss budget.
export const START_CASH = 10_000_000
const MAX_TRADES = 1000
const AMOUNT = z.int().positive()
const TEXT = z.string().trim().min(1).max(500)
const PLAN = z.strictObject({
  reason: TEXT,
  days: AMOUNT.max(3650),
  invalidation: TEXT,
  maxLoss: AMOUNT,
  evidence: TEXT.optional(),
})
const LABEL = z
  .string()
  .max(160)
  .refine((value) => value.trim().length > 0)
const SESSION = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/)
  .refine((time) => {
    const clock = time.slice(11)
    return (
      z.iso.date().safeParse(time.slice(0, 10)).success &&
      ((clock >= '09:30:00' && clock <= '11:30:00') || (clock >= '13:00:00' && clock <= '15:00:00'))
    )
  })
const RECORD = z.strictObject({
  id: AMOUNT,
  time: SESSION,
  code: LABEL,
  name: LABEL,
  side: z.enum(['buy', 'sell']),
  shares: AMOUNT,
  price: AMOUNT,
  fee: AMOUNT,
  cash: z.int().nonnegative(),
  realized: z.int(),
  plan: PLAN.optional(),
})
const WIRE = z.strictObject({
  version: z.literal(1),
  checksum: z.string().length(8),
  trades: z.array(RECORD).max(MAX_TRADES),
})

export type Plan = Readonly<z.infer<typeof PLAN>>
export type Trade = Readonly<Omit<z.infer<typeof RECORD>, 'plan'> & { plan?: Plan | undefined }>
export interface Ledger {
  readonly trades: readonly Trade[]
}
export interface Position {
  code: string
  name: string
  shares: number
  available: number
  cost: number
  price: number | null
  marketValue: number | null
  unrealized: number | null
}
export interface HoldingPlan {
  id: number
  code: string
  name: string
  time: string
  initialShares: number
  shares: number
  cost: number
  unrealized: number | null
  plan: Plan
  heldDays: number | null
  dueDate: string
  atRisk: boolean | null
}
export interface Summary {
  cash: number
  positions: Position[]
  plans: HoldingPlan[]
  marketValue: number | null
  equity: number | null
  unrealized: number | null
  profit: number | null
  realized: number
  fees: number
}
type TradeError = 'quote' | 'time' | 'shares' | 'plan' | 'cash' | 'available' | 'limit'
export type TradeResult = { ok: true; book: Ledger } | { ok: false; error: TradeError }
type Order = Pick<Trade, 'time' | 'code' | 'name' | 'side' | 'shares' | 'price' | 'plan'>
interface Lot {
  buyId: number
  day: string
  shares: number
  cost: number
}
interface Account {
  cash: number
  fees: number
  realized: number
  holdings: Map<string, { name: string; lots: Lot[] }>
  trades: Trade[]
}

function seal(trades: Trade[]): Ledger {
  return Object.freeze({ trades: Object.freeze(trades) })
}

export function emptyLedger(): Ledger {
  return seal([])
}

// Multiplication may overflow a safe JS number even when the final quotient fits.
function prorate(amount: number, part: number, whole: number): number {
  const numerator = BigInt(amount) * BigInt(part)
  return Number((numerator + BigInt(whole) / 2n) / BigInt(whole))
}

export function feeFor(side: Trade['side'], amount: number): number {
  if (!Number.isSafeInteger(amount) || amount <= 0) return 0
  const commission = Math.max(500, prorate(amount, 3, 10000))
  return commission + (side === 'sell' ? prorate(amount, 5, 10000) : 0)
}

function available(lots: Lot[], day: string): number {
  return lots.reduce((sum, lot) => sum + (lot.day < day ? lot.shares : 0), 0)
}

// FIFO. Every residual fen stays with the unsold shares of its original lot.
function releaseCost(lots: Lot[], shares: number): number {
  let cost = 0
  while (shares > 0) {
    const lot = lots[0]!
    const quantity = Math.min(shares, lot.shares)
    const portion = prorate(lot.cost, quantity, lot.shares)
    cost += portion
    lot.cost -= portion
    lot.shares -= quantity
    shares -= quantity
    if (!lot.shares) lots.shift()
  }
  return cost
}

function applyOrder(account: Account, order: Order): TradeError | undefined {
  const { time, code, name, side, shares, price } = order
  const day = time.slice(0, 10)
  if (account.trades.length >= MAX_TRADES) return 'limit'
  if (time < (account.trades.at(-1)?.time ?? '')) return 'time'
  if (!Number.isSafeInteger(shares) || shares <= 0 || shares % 100) return 'shares'
  const amount = shares * price
  if (!Number.isSafeInteger(amount) || amount <= 0) return 'shares'
  const fee = feeFor(side, amount)
  const holding = account.holdings.get(code) ?? { name, lots: [] }
  const buying = side === 'buy'
  let plan: Plan | undefined
  if (buying) {
    const parsed = PLAN.safeParse(order.plan)
    if (!parsed.success || parsed.data.maxLoss > amount + fee) return 'plan'
    plan = Object.freeze(parsed.data)
  } else {
    if (order.plan !== undefined) return 'plan'
    if (shares > available(holding.lots, day)) return 'available'
  }
  const cash = account.cash + (buying ? -(amount + fee) : amount - fee)
  if (cash < 0) return 'cash'
  if (!Number.isSafeInteger(cash) || !Number.isSafeInteger(account.fees + fee)) return 'limit'
  let realized = 0
  if (buying) {
    holding.lots.push({ buyId: account.trades.length + 1, day, shares, cost: amount + fee })
    account.holdings.set(code, holding)
  } else {
    realized = amount - fee - releaseCost(holding.lots, shares)
    if (!holding.lots.length) account.holdings.delete(code)
  }
  if (!Number.isSafeInteger(account.realized + realized)) return 'limit'
  account.cash = cash
  account.fees += fee
  account.realized += realized
  account.trades.push(
    Object.freeze({
      id: account.trades.length + 1,
      time,
      code,
      name,
      side,
      shares,
      price,
      fee,
      cash,
      realized,
      ...(plan ? { plan } : {}),
    }),
  )
}

function replay(trades: readonly Trade[]): Account {
  const account: Account = { cash: START_CASH, fees: 0, realized: 0, holdings: new Map(), trades: [] }
  for (const row of trades) {
    if (applyOrder(account, row)) throw new Error('invalid-ledger')
  }
  return account
}

export function currentPrice(stock: Stock, now: number): number | null {
  const q = stock.quote
  if (!q || !stock.bars.length || !SESSION.safeParse(q.time).success || !snapshotFresh(stock, now))
    return null
  if (Date.parse(q.time.replace(' ', 'T') + '+08:00') > now) return null
  if (![q.close, q.open, q.high, q.low, q.prevClose, q.volume].every((n) => Number.isFinite(n) && n > 0))
    return null
  if (q.low > Math.min(q.open, q.close) || q.high < Math.max(q.open, q.close)) return null
  const price = Math.round(q.close * 100)
  return Number.isSafeInteger(price) && price / 100 === q.close ? price : null
}

export function trade(
  book: Ledger,
  stock: Stock,
  side: Trade['side'],
  shares: number,
  now: number,
  plan?: Plan,
): TradeResult {
  const price = currentPrice(stock, now)
  const { code, name, quote } = stock
  if (!quote || price === null || !LABEL.safeParse(code).success || !LABEL.safeParse(name).success) {
    return { ok: false, error: 'quote' }
  }
  const account = replay(book.trades)
  const error = applyOrder(account, { time: quote.time, code, name, side, shares, price, plan })
  return error ? { ok: false, error } : { ok: true, book: seal(account.trades) }
}

const DAY_MS = 86400000
const BEIJING_OFFSET = 8 * 3600000

function holdingPlan(lot: Lot, buy: Trade, price: number | null, calendarNow: number): HoldingPlan {
  const { id, code, name, time, plan } = buy
  if (!plan) throw new Error('invalid-ledger')
  const start = Date.parse(lot.day)
  const heldDays =
    Number.isFinite(calendarNow) && calendarNow >= Date.parse(time.replace(' ', 'T') + '+08:00')
      ? Math.floor((calendarNow + BEIJING_OFFSET - start) / DAY_MS)
      : null
  const unrealized = price === null ? null : price * lot.shares - lot.cost
  return {
    id,
    code,
    name,
    time,
    plan,
    initialShares: buy.shares,
    shares: lot.shares,
    cost: lot.cost,
    unrealized,
    heldDays,
    dueDate: new Date(start + plan.days * DAY_MS).toISOString().slice(0, 10),
    atRisk: unrealized === null ? null : unrealized <= -plan.maxLoss,
  }
}

export function summary(book: Ledger, stocks: readonly Stock[], now: number, calendarNow = now): Summary {
  const { cash, fees, realized, holdings, trades } = replay(book.trades)
  const clock = new Date(now + BEIJING_OFFSET)
  const day = Number.isFinite(clock.valueOf()) ? clock.toISOString().slice(0, 10) : ''
  // Different symbols can have fresh quotes a few seconds apart. Only require
  // the quote to cover this holding's last fill, while guarding a clock rewind.
  const latest = trades.at(-1)
  const rewound = latest && calendarNow < Date.parse(latest.time.replace(' ', 'T') + '+08:00')
  const lastByCode = new Map(trades.map((row) => [row.code, row.time]))
  const positions: Position[] = []
  const plans: HoldingPlan[] = []
  let marketValue: number | null = 0
  for (const [code, { name, lots }] of holdings) {
    const shares = lots.reduce((sum, lot) => sum + lot.shares, 0)
    const cost = lots.reduce((sum, lot) => sum + lot.cost, 0)
    const stock = stocks.find((s) => s.code === code)
    const price =
      !rewound && stock?.quote && stock.quote.time >= lastByCode.get(code)! ? currentPrice(stock, now) : null
    const value = price !== null && Number.isSafeInteger(price * shares) ? price * shares : null
    // Reuse the exact FIFO remainders used for both the position and realized P&L.
    for (const lot of lots) {
      plans.push(holdingPlan(lot, trades[lot.buyId - 1]!, value === null ? null : price, calendarNow))
    }
    positions.push({
      code,
      name,
      shares,
      available: available(lots, day),
      cost,
      price,
      marketValue: value,
      unrealized: value === null ? null : value - cost,
    })
    marketValue = marketValue === null || value === null ? null : marketValue + value
  }
  if (marketValue !== null && !Number.isSafeInteger(cash + marketValue)) marketValue = null
  const equity = marketValue === null ? null : cash + marketValue
  const profit = equity === null ? null : equity - START_CASH
  return {
    cash,
    fees,
    realized,
    positions,
    plans,
    marketValue,
    equity,
    profit,
    unrealized: profit === null ? null : profit - realized,
  }
}

// A local checksum detects edits and corruption. It cannot authenticate a browser's owner.
function checksum(text: string): string {
  let value = 2166136261
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619)
  return (value >>> 0).toString(16).padStart(8, '0')
}

export function saveLedger(book: Ledger): string {
  const trades = book.trades
  return JSON.stringify({ version: 1, checksum: checksum(JSON.stringify(trades)), trades })
}

export function loadLedger(raw: string | null): Ledger | null {
  if (raw === null) return emptyLedger()
  if (!raw || raw.length > 9_000_000) return null
  try {
    const { trades } = WIRE.parse(JSON.parse(raw) as unknown)
    // Rebuild every derived field and require the exact canonical document.
    const book = seal(replay(trades).trades)
    return saveLedger(book) === raw ? book : null
  } catch {
    return null
  }
}
