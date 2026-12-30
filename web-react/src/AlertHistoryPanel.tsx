import { useState } from 'react'
import { BellOff, BellRing, ChevronDown } from 'lucide-react'
import { t } from './i18n'
import { fmt, KEYS, type Thresholds } from './market'
import type { AlertHistory, StockAlerts } from './alert-history'
import './alert-history.css'

interface MuteProps {
  history: AlertHistory
  code: string
  condition?: keyof Thresholds
}

function MuteButton({ history, code, condition }: MuteProps) {
  const muted = condition ? history.isMuted(code, condition) : history.mutes.get(code)?.length === KEYS.length
  const action = t(muted ? 'alertHistory.unmute' : 'alertHistory.mute')
  const metric = condition ? t('factor.' + condition) : t('alertHistory.all')
  const Icon = muted ? BellRing : BellOff
  return (
    <button
      type="button"
      className="btn"
      aria-label={t('alertHistory.button', { action, code, condition: metric })}
      aria-pressed={muted}
      onClick={() => history.toggle(code, condition)}
    >
      <Icon size={14} aria-hidden="true" />
      {condition ? action : t('alertHistory.bulk', { action })}
    </button>
  )
}

interface Props {
  history: AlertHistory
  thresholds: Thresholds
}
interface ConditionsProps extends Props {
  current: StockAlerts
}
function Conditions({ history, current, thresholds }: ConditionsProps) {
  return (
    <div className="alert-history-grid">
      {KEYS.map((key) => {
        const trace = current.conditions[key]
        const limit = fmt(thresholds[key]) + (key === 'ratio' ? '' : '%')
        return (
          <article key={key} data-condition={key}>
            <header>
              <strong>{t('factor.' + key)}</strong>
              <span data-phase={trace.phase}>{t('alertHistory.' + trace.phase)}</span>
            </header>
            <div className="alert-history-times">
              {trace.first && <p>{t('alertHistory.start', { time: trace.first })}</p>}
              {trace.last && trace.last !== trace.first && (
                <p>{t('alertHistory.latest', { time: trace.last })}</p>
              )}
              {trace.recovered && <p>{t('alertHistory.ended', { time: trace.recovered })}</p>}
              {trace.phase === 'quiet' && <p>{t('alertHistory.sampled', { time: current.observed })}</p>}
              {trace.phase === 'unknown' && <p>{t('alertHistory.waiting')}</p>}
              {trace.previous && (
                <p>
                  {t('alertHistory.previous', {
                    start: trace.previous.first.slice(11),
                    end: trace.previous.recovered.slice(11),
                  })}
                </p>
              )}
            </div>
            <footer>
              <span>{t('alertHistory.line', { limit })}</span>
              <MuteButton code={current.code} condition={key} history={history} />
            </footer>
          </article>
        )
      })}
    </div>
  )
}

export function AlertHistoryPanel({ history, thresholds }: Props) {
  const symbols = [...history.records.values()]
  const recorded = symbols.filter((row) => KEYS.some((k) => row.conditions[k].first))
  const [selected, select] = useState(() => (recorded[0] ?? symbols[0])?.code ?? '')
  const current = history.records.get(selected)
  const muted = [...history.mutes.values()].reduce((n, keys) => n + keys.length, 0)
  if (!current) return null
  return (
    <details className="alert-history">
      <summary>
        <ChevronDown size={16} aria-hidden="true" />
        <b>{t('alertHistory.title')}</b>
        <span>{t('alertHistory.overview', { n: recorded.length })}</span>
        {muted > 0 && <strong>{t('alertHistory.mutedCount', { n: muted })}</strong>}
      </summary>
      <div className="alert-history-content">
        <div className="alert-history-controls">
          <label>
            {t('alertHistory.choose')}
            <select
              value={current.code}
              aria-label={t('alertHistory.choose')}
              onChange={(e) => select(e.target.value)}
            >
              {symbols.map(({ code, name }) => {
                const n = history.mutes.get(code)?.length ?? 0
                return (
                  <option key={code} value={code}>
                    {t(n ? 'alertHistory.option' : 'alertHistory.mark', { code, name, n })}
                  </option>
                )
              })}
            </select>
          </label>
          <MuteButton history={history} code={current.code} />
        </div>
        <Conditions current={current} thresholds={thresholds} history={history} />
        <p>{t('alertHistory.note')}</p>
        <p>{t('alertHistory.scope')}</p>
      </div>
    </details>
  )
}
