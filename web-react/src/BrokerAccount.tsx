import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, Clock3, LockKeyhole, RefreshCw, ShieldCheck } from 'lucide-react'
import { t } from './i18n'
import {
  BrokerError,
  brokerMode,
  brokerSnapshot,
  expiresAt,
  localBrokerEnabled,
  type BrokerIssue,
  type BrokerMode,
  type BrokerSnapshot,
} from './broker'
import './broker.css'

const MONEY = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const QUOTE = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
const SHARES = new Intl.NumberFormat('zh-CN')
const PNL = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  signDisplay: 'exceptZero',
})
const BEIJING = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'medium',
  timeStyle: 'medium',
  hourCycle: 'h23',
})
const COLUMNS = ['volume', 'availableNow', 'vwap', 'price', 'fpnl'] as const
const FORMATS = { volume: SHARES, availableNow: SHARES, vwap: QUOTE, price: QUOTE, fpnl: PNL }
const FUNDS = ['nav', 'available', 'marketValue'] as const

function AccountSummary({ snapshot }: { snapshot: BrokerSnapshot }) {
  const { positions, asOf } = snapshot
  return (
    <>
      <section className="panel broker-funds">
        <dl>
          {FUNDS.map((k) => {
            const amount = snapshot[k]
            return (
              <div key={k}>
                <dt>{t('broker.' + k)}</dt>
                <dd>
                  {amount === null ? '—' : MONEY.format(amount)} <small>{t('broker.currency')}</small>
                </dd>
              </div>
            )
          })}
        </dl>
        <div className="broker-time">
          <time dateTime={asOf}>
            <Clock3 size={14} aria-hidden="true" />
            {t('broker.last', { time: BEIJING.format(new Date(asOf)) })}
          </time>
          <span>{t('broker.poll')}</span>
        </div>
      </section>
      <section className="panel broker-positions" aria-labelledby="broker-positions-title">
        <header className="panel-head">
          <h2 id="broker-positions-title">{t('broker.positions')}</h2>
          <span>{t('broker.count', { total: positions.length })}</span>
        </header>
        {!positions.length ? (
          <p className="broker-empty">{t('broker.none')}</p>
        ) : (
          <>
            <table aria-labelledby="broker-positions-title">
              <thead>
                <tr>
                  <th scope="col">{t('broker.columns.symbol')}</th>
                  {COLUMNS.map((k) => (
                    <th key={k} scope="col">
                      {t('broker.columns.' + k)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {positions.map((row) => (
                  <tr key={row.symbol}>
                    <th scope="row">{row.symbol}</th>
                    {COLUMNS.map((k) => {
                      const n = row[k]
                      const tone = k === 'fpnl' && n ? (n > 0 ? 'broker-gain' : 'broker-loss') : ''
                      return (
                        <td key={k} className={tone} data-label={t('broker.columns.' + k)}>
                          {n === null ? '—' : FORMATS[k].format(n)}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="broker-foot">{t('broker.facts')}</p>
          </>
        )}
      </section>
    </>
  )
}

function BrokerView({ mode }: { mode: BrokerSnapshot['mode'] }) {
  const demo = mode === 'demo'
  const [locked, setLocked] = useState(!demo)
  const [busy, setBusy] = useState(false)
  const [data, setData] = useState<BrokerSnapshot | null>(null)
  const [issue, setIssue] = useState<BrokerIssue | null>(null)
  const credential = useRef('')
  const draft = useRef<HTMLInputElement>(null)
  const active = useRef<AbortController | null>(null)

  const forget = useCallback(() => {
    active.current?.abort()
    active.current = null
    credential.current = ''
    if (draft.current) draft.current.value = ''
  }, [])
  const hide = useCallback(() => {
    forget()
    setData(null)
    setBusy(false)
    setIssue(null)
    setLocked(!demo)
  }, [demo, forget])

  const refresh = useCallback(async () => {
    if (document.hidden || active.current || (!demo && !credential.current)) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setIssue(null)
    try {
      const snapshot = await brokerSnapshot(mode, controller.signal, credential.current)
      if (!controller.signal.aborted && !document.hidden) setData(snapshot)
    } catch (error) {
      if (controller.signal.aborted || document.hidden) return
      const cause = error instanceof BrokerError ? error.issue : 'connection'
      if (cause === 'auth' && !demo) hide()
      setData(null)
      setIssue(cause)
    } finally {
      if (active.current === controller) {
        active.current = null
        setBusy(false)
      }
    }
  }, [mode, demo, hide])

  useLayoutEffect(() => {
    function visibility() {
      if (document.hidden) hide()
      else if (demo) void refresh()
    }
    document.addEventListener('visibilitychange', visibility)
    window.addEventListener('pagehide', hide)
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      window.removeEventListener('pagehide', hide)
      forget()
    }
  }, [demo, forget, hide, refresh])

  useEffect(() => {
    if (locked) return
    void refresh()
    const timer = window.setInterval(refresh, 30_000)
    return () => window.clearInterval(timer)
  }, [locked, refresh])

  useEffect(() => {
    if (!data) return
    const timer = window.setTimeout(
      () => {
        setData(null)
        setIssue('expired')
      },
      Math.max(0, expiresAt(data) - Date.now()),
    )
    return () => window.clearTimeout(timer)
  }, [data])

  return (
    <>
      <div className="broker-bar">
        <strong className={demo ? 'broker-demo' : 'broker-connected'}>
          <ShieldCheck size={16} aria-hidden="true" />
          {t('broker.mode.' + mode)}
        </strong>
        <span>{t(demo ? 'broker.demoHint' : 'broker.privacy')}</span>
        {!locked && (
          <div className="broker-controls">
            <button type="button" className="btn" onClick={refresh} disabled={busy}>
              <RefreshCw size={15} aria-hidden="true" />
              {t('broker.sync')}
            </button>
            {!demo && (
              <button type="button" className="btn primary-btn" onClick={hide}>
                <LockKeyhole size={15} aria-hidden="true" />
                {t('broker.lock')}
              </button>
            )}
          </div>
        )}
      </div>
      {issue && (
        <p className="broker-error" role="alert">
          {t('broker.error.' + issue)}
        </p>
      )}
      {locked && (
        <section className="panel broker-private">
          <h2>
            <LockKeyhole size={19} className="blue" aria-hidden="true" />
            {t('broker.locked')}
          </h2>
          <p id="broker-tip">{t('broker.instructions')}</p>
          <form
            autoComplete="off"
            onSubmit={(event) => {
              event.preventDefault()
              if (document.hidden || !draft.current) return
              credential.current = draft.current.value
              draft.current.value = ''
              setIssue(null)
              setLocked(false)
            }}
          >
            <label>
              {t('broker.key')}
              <input
                ref={draft}
                type="password"
                required
                maxLength={128}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                aria-describedby="broker-tip"
              />
            </label>
            <button type="submit" className="btn primary-btn">
              {t('broker.unlock')}
            </button>
          </form>
        </section>
      )}
      {busy && !data && <p role="status">{t('broker.updating')}</p>}
      {!locked && data && <AccountSummary snapshot={data} />}
    </>
  )
}

export function BrokerAccount({ back }: { back: () => void }) {
  const local = localBrokerEnabled()
  const [mode, setMode] = useState<BrokerMode | null>(local ? null : 'off')
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!local) return
    const controller = new AbortController()
    brokerMode(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setMode(value)
      },
      () => {
        if (!controller.signal.aborted) setFailed(true)
      },
    )
    return () => controller.abort()
  }, [local, attempt])
  return (
    <div className="broker">
      <header className="broker-head">
        <div>
          <h1>{t('broker.title')}</h1>
          <p>{t('broker.note')}</p>
        </div>
        <button type="button" className="btn" onClick={back}>
          <ArrowLeft size={15} aria-hidden="true" />
          {t('broker.back')}
        </button>
      </header>
      {failed ? (
        <div className="broker-error" role="alert">
          {t('broker.error.connection')}
          <button
            type="button"
            className="btn"
            onClick={() => {
              setFailed(false)
              retry((n) => n + 1)
            }}
          >
            {t('broker.tried')}
          </button>
        </div>
      ) : mode === null ? (
        <p role="status">{t('broker.checking')}</p>
      ) : mode === 'off' ? (
        <section className="panel broker-private">
          <h2>{t(local ? 'broker.disabled' : 'broker.offline')}</h2>
          <p>{t('broker.steps')}</p>
          <code>python api-python/server.py --broker demo</code>
        </section>
      ) : (
        <BrokerView mode={mode} />
      )}
    </div>
  )
}
