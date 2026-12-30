import { useState } from 'react'
import {
  Activity,
  ArrowRight,
  SlidersHorizontal,
  ChartNoAxesColumn,
  TrendingUp,
  AudioLines,
  ChartSpline,
} from 'lucide-react'
import { monitorRow, type MonitorRow } from './monitor'
import type { AlertHistory } from './alert-history'
import { AlertHistoryPanel } from './AlertHistoryPanel'
import { Modal } from './Modal'
import { t } from './i18n'
import { COLOR, fmt, DEFAULTS, KEYS, pct, type Thresholds } from './market'
import type { Stock } from './types'

type Key = keyof Thresholds
function format(k: Key, value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (k === 'ratio') return fmt(value)
  return k === 'amplitude' ? fmt(value) + '%' : pct(value)
}
const ICONS = { ratio: ChartNoAxesColumn, rise: TrendingUp, amplitude: AudioLines, bias: ChartSpline }
interface Props {
  thresholds: Thresholds
  now: number
  history: AlertHistory
}

export function FactorSummary({
  stock,
  thresholds,
  now,
  more,
  history,
}: { stock: Stock; more: () => void } & Props) {
  const { values, hits: alerts, active, quote } = monitorRow(stock, thresholds, now, history.isMuted)
  return (
    <section className="panel factor-summary">
      <div className="panel-head">
        <h2>
          <Activity size={19} className="blue" />
          {active ? t('factor.title') : t('monitor.close', { date: quote.time })}
        </h2>
        <button className="link" onClick={more}>
          {t('factor.more')}
          <ArrowRight size={14} />
        </button>
      </div>
      <div className="meters">
        {KEYS.map((k) => {
          const Icon = ICONS[k],
            hit = alerts.includes(k)
          return (
            <div key={k} className={'meter ' + k}>
              <span>
                <Icon size={16} />
                {t('factor.' + k)}
                {hit && <i aria-label={t('factor.tag')} title={t('factor.tag')} />}
              </span>
              <b className={k === 'bias' || k === 'rise' ? COLOR(values[k]) : ''}>
                {active ? format(k, values[k]) : '—'}
              </b>
              <div className="track">
                <div
                  style={{
                    width:
                      (active ? Math.min(100, (Math.abs(values[k] || 0) / thresholds[k]) * 100) : 0) + '%',
                  }}
                />
              </div>
              <small>
                {t('factor.threshold', { n: fmt(thresholds[k]) + (k === 'ratio' ? '' : '%') })}
                {history.isMuted(stock.code, k) && ' · ' + t('monitor.muted')}
              </small>
            </div>
          )
        })}
      </div>
    </section>
  )
}
interface TableProps extends Props {
  stocks: Stock[]
  novice: boolean
  only: boolean
  filter: (only: boolean) => void
  choose: (code: string) => void
  settings: () => void
}

function ReasonList({ row }: { row: MonitorRow }) {
  if (!row.active) return <span>{t('monitor.last', { date: row.quote.time })}</span>
  return (
    <>
      {row.reasons.map(({ key, label, text }) => (
        <p key={key}>
          <b>{label}</b>
          {text}
        </p>
      ))}
      {row.partial && <span>{t('monitor.partialMetrics')}</span>}
      {!!row.mutedHits.length && <span>{t('alertHistory.mutedMatches', { n: row.mutedHits.length })}</span>}
      {!row.partial && !row.hits.length && !row.mutedHits.length && <span>{t('monitor.quiet')}</span>}
    </>
  )
}

export function FactorTable({
  stocks,
  thresholds,
  now,
  choose,
  settings,
  only,
  filter,
  novice,
  history,
}: TableProps) {
  const rows = stocks
    .map((stock) => monitorRow(stock, thresholds, now, history.isMuted))
    .sort((a, b) => b.hits.length - a.hits.length || Number(b.active) - Number(a.active))
  const triggered = rows.filter((r) => r.hits.length)
  const visible = only ? triggered : rows
  const active = rows.filter((row) => row.active).length
  return (
    <section className="panel report monitor-panel">
      <div className="panel-head">
        <h2>
          <Activity className="blue" />
          {t('factor.monitor')}
          <small>{t('factor.count', { n: triggered.length })}</small>
        </h2>
        <div className="actions">
          <label>
            <input type="checkbox" checked={only} onChange={(e) => filter(e.target.checked)} />
            {t('factor.only')}
          </label>
          <button className="btn" onClick={settings}>
            <SlidersHorizontal size={15} />
            {t('factor.adjust')}
          </button>
        </div>
      </div>
      <p className="hint monitor-hint">
        <b>{t('monitor.count', { active, total: rows.length })}</b>
        {t(novice ? 'monitor.tip' : 'factor.tip')}
      </p>
      <AlertHistoryPanel history={history} thresholds={thresholds} />
      <div className="table-wrap">
        <table className={novice ? 'monitor-simple' : 'monitor-numeric'}>
          <thead>
            <tr>
              <th>{t('list.stock')}</th>
              <th>{t('monitor.latest')}</th>
              {novice ? (
                <th className="monitor-reasons">{t('monitor.reason')}</th>
              ) : (
                KEYS.map((k) => (
                  <th key={k}>
                    {t('factor.' + k)}
                    <small>
                      {' '}
                      ≥ {thresholds[k]}
                      {k === 'ratio' ? '' : '%'}
                    </small>
                  </th>
                ))
              )}
              <th>{t('factor.status')}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => (
              <tr key={row.stock.code}>
                <td>
                  <button className="stock-link" onClick={() => choose(row.stock.code)}>
                    {row.stock.name}
                    <small>{row.stock.code}</small>
                  </button>
                </td>
                <td className="monitor-price">
                  <b>{fmt(row.quote.close)}</b>
                  <small className={row.active ? '' : 'close-stamp'} title={row.quote.time}>
                    {row.active ? row.quote.time.slice(11) : t('monitor.close', { date: row.quote.time })}
                  </small>
                </td>
                {novice ? (
                  <td className="monitor-reasons">
                    <ReasonList row={row} />
                  </td>
                ) : (
                  KEYS.map((k) => (
                    <td key={k}>
                      <span className={row.hits.includes(k) ? 'trigger' : ''}>
                        {row.active ? format(k, row.values[k]) : '—'}
                      </span>
                    </td>
                  ))
                )}
                <td>
                  <span className={'badge ' + (row.hits.length ? 'major' : 'ordinary')}>{row.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!visible.length && (
        <p className="hint" role="status">
          {t(active ? 'factor.empty' : 'monitor.noWatch')}
        </p>
      )}
    </section>
  )
}
export function Settings({
  thresholds,
  save,
  close,
  demo,
}: {
  thresholds: Thresholds
  save: (v: Thresholds) => void
  close: () => void
  demo: boolean
}) {
  const [draft, set] = useState<Record<Key, string | number>>(thresholds)
  return (
    <Modal title={t('settings')} onClose={close}>
      <form
        className="dialog-body"
        onSubmit={(e) => {
          e.preventDefault()
          save({ ratio: +draft.ratio, rise: +draft.rise, bias: +draft.bias, amplitude: +draft.amplitude })
          close()
        }}
      >
        <h3>{t('factor.rule')}</h3>
        <p>{t('factor.help')}</p>
        <div className="inputs">
          {KEYS.map((k) => (
            <label key={k}>
              {t('factor.' + k)} {k === 'ratio' ? '' : '(%)'}
              <input
                type="number"
                min=".01"
                max="1000"
                step=".01"
                required
                value={draft[k]}
                onChange={(e) => set({ ...draft, [k]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <p>{t('factor.tip')}</p>
        <h3>{t('factor.data')}</h3>
        <p>{t(demo ? 'factor.demo' : 'factor.live')}</p>
        <p>{t('factor.provider')}</p>
        <div className="actions">
          <button className="btn" type="button" onClick={() => set(DEFAULTS)}>
            {t('factor.reset')}
          </button>
          <button className="btn primary-btn" type="submit">
            {t('factor.apply')}
          </button>
        </div>
      </form>
    </Modal>
  )
}
