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
import { Modal } from './Modal'
import { t } from './i18n'
import {
  factors,
  COLOR,
  fmt,
  DEFAULTS,
  KEYS,
  latest,
  pct,
  signals,
  snapshotFresh,
  type Thresholds,
} from './market'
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
}

export function FactorSummary({ stock, thresholds, now, more }: { stock: Stock; more: () => void } & Props) {
  const values = factors(stock),
    alerts = signals(stock, thresholds, now)
  return (
    <section className="panel factor-summary">
      <div className="panel-head">
        <h2>
          <Activity size={19} className="blue" />
          {t('factor.title')}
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
              <b className={k === 'bias' || k === 'rise' ? COLOR(values[k]) : ''}>{format(k, values[k])}</b>
              <div className="track">
                <div
                  style={{ width: Math.min(100, (Math.abs(values[k] || 0) / thresholds[k]) * 100) + '%' }}
                />
              </div>
              <small>{t('factor.threshold', { n: fmt(thresholds[k]) + (k === 'ratio' ? '' : '%') })}</small>
            </div>
          )
        })}
      </div>
    </section>
  )
}
interface TableProps extends Props {
  stocks: Stock[]
  choose: (code: string) => void
  settings: () => void
}
export function FactorTable({ stocks, thresholds, now, choose, settings }: TableProps) {
  const [only, filter] = useState(false)
  const rows = stocks
    .map((stock) => ({ stock, values: factors(stock), hits: signals(stock, thresholds, now) }))
    .sort((a, b) => b.hits.length - a.hits.length)
  const visible = rows.filter((r) => !only || r.hits.length > 0)
  return (
    <section className="panel report">
      <div className="panel-head">
        <h2>
          <Activity className="blue" />
          {t('factor.monitor')}
          <small>{t('factor.count', { n: rows.filter((r) => r.hits.length).length })}</small>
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
      <p className="hint">{t('factor.tip')}</p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t('list.stock')}</th>
              <th>{t('factor.price')}</th>
              {KEYS.map((k) => (
                <th key={k}>
                  {t('factor.' + k)}
                  <small>
                    {' '}
                    ≥ {thresholds[k]}
                    {k === 'ratio' ? '' : '%'}
                  </small>
                </th>
              ))}
              <th>{t('factor.status')}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map(({ stock, values, hits }) => (
              <tr key={stock.code}>
                <td>
                  <button className="stock-link" onClick={() => choose(stock.code)}>
                    {stock.name}
                    <small>{stock.code}</small>
                  </button>
                </td>
                <td>{fmt(latest(stock).close)}</td>
                {KEYS.map((k) => (
                  <td key={k}>
                    <span className={hits.includes(k) ? 'trigger' : ''}>{format(k, values[k])}</span>
                  </td>
                ))}
                <td>
                  <span className={'badge ' + (hits.length ? 'major' : 'ordinary')}>
                    {!snapshotFresh(stock, now)
                      ? t('factor.unavailable')
                      : hits.length
                        ? t('factor.hit', { n: hits.length })
                        : t('factor.normal')}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!visible.length && <p className="hint">{t('factor.empty')}</p>}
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
