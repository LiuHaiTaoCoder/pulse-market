import { z } from 'zod'

const FRAME = z.strictObject({
  requestId: z.string().regex(/^[\da-f]{32}$/i),
  code: z.int().nonnegative(),
  message: z.string().max(512),
  data: z.unknown(),
})
const STATUS = z.strictObject({ mode: z.enum(['off', 'demo', 'emquant']) })
const MONEY = z.number().finite().min(-1e15).max(1e15)
const POSITION = z
  .strictObject({
    symbol: z.string().regex(/^(?:SHSE\.6\d{5}|SZSE\.[03]\d{5}|BJSE\.[489]\d{5})$/),
    volume: z.int().positive().max(1e15),
    availableNow: z.int().nonnegative().nullable(),
    vwap: MONEY.positive().nullable(),
    price: MONEY.positive().nullable(),
    fpnl: MONEY.nullable(),
  })
  .refine((row) => row.availableNow === null || row.availableNow <= row.volume)
const SNAPSHOT = z
  .strictObject({
    mode: z.enum(['demo', 'emquant']),
    asOf: z.iso.datetime(),
    nav: MONEY.nonnegative(),
    available: MONEY.nonnegative(),
    marketValue: MONEY.nonnegative().nullable(),
    positions: z
      .array(POSITION)
      .max(1000)
      .refine((rows) => new Set(rows.map((row) => row.symbol)).size === rows.length),
  })
  .refine((data) => data.positions.length > 0 || !data.marketValue)

export type BrokerMode = z.infer<typeof STATUS>['mode']
export type BrokerSnapshot = z.infer<typeof SNAPSHOT>
export type BrokerIssue = 'auth' | 'limited' | 'waiting' | 'expired' | 'invalid' | 'timeout' | 'connection'

export class BrokerError extends Error {
  constructor(readonly issue: BrokerIssue) {
    super(issue)
  }
}

export function localBrokerEnabled(): boolean {
  return (
    !import.meta.env.DEV &&
    (location.protocol === 'http:' || location.protocol === 'https:') &&
    (location.hostname === '127.0.0.1' || location.hostname === 'localhost')
  )
}

function errorCode(code: number): BrokerIssue {
  switch (code) {
    case 40100:
    case 40300:
      return 'auth'
    case 41000:
      return 'expired'
    case 42900:
      return 'limited'
    case 50300:
      return 'waiting'
    default:
      return 'connection'
  }
}

async function request(
  resource: 'broker-status' | 'broker-snapshots',
  signal: AbortSignal,
  key = '',
): Promise<unknown> {
  if (!localBrokerEnabled()) throw new BrokerError('connection')
  const timeout = AbortSignal.timeout(8000)
  const headers = new Headers({ 'X-Pulse-Client': 'dashboard' })
  if (key) headers.set('Authorization', 'Bearer ' + key)
  try {
    const response = await fetch(new URL('/api/v1/' + resource, location.origin), {
      signal: AbortSignal.any([signal, timeout]),
      headers,
      credentials: 'omit',
      mode: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    })
    const raw: unknown = await response.json()
    const frame = FRAME.safeParse(raw)
    if (!frame.success) throw new BrokerError('invalid')
    if (!response.ok || frame.data.code !== 0) {
      throw new BrokerError(errorCode(frame.data.code))
    }
    return frame.data.data
  } catch (error) {
    if (error instanceof BrokerError) throw error
    throw new BrokerError(timeout.aborted ? 'timeout' : 'connection')
  }
}

export async function brokerMode(signal: AbortSignal): Promise<BrokerMode> {
  const status = STATUS.safeParse(await request('broker-status', signal))
  if (!status.success) throw new BrokerError('invalid')
  return status.data.mode
}

export function expiresAt(snapshot: BrokerSnapshot): number {
  return Date.parse(snapshot.asOf) + 90_000
}

export async function brokerSnapshot(
  mode: BrokerSnapshot['mode'],
  signal: AbortSignal,
  key: string,
): Promise<BrokerSnapshot> {
  if (mode === 'emquant' && !/^[A-Za-z0-9_-]{32,128}$/.test(key)) throw new BrokerError('auth')
  const result = SNAPSHOT.safeParse(await request('broker-snapshots', signal, mode === 'emquant' ? key : ''))
  if (!result.success || result.data.mode !== mode) throw new BrokerError('invalid')
  const now = Date.now()
  if (Date.parse(result.data.asOf) > now + 5000) throw new BrokerError('invalid')
  if (expiresAt(result.data) <= now) throw new BrokerError('expired')
  return result.data
}
