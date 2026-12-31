import { useState } from 'react'
import { ArrowRight, Bell, CalendarClock, ChevronDown } from 'lucide-react'
import { t } from './i18n'
import { fmt, signed } from './market'
import { emptyLedger, summary, trade, type HoldingPlan } from './paper'
import type { Stock } from './types'
import './holding-plans.css'

interface Props {
  plans: readonly HoldingPlan[]
}

function isDue(item: HoldingPlan): boolean {
  return item.heldDays !== null && item.heldDays >= item.plan.days
}

function needsReview(item: HoldingPlan): boolean {
  return item.atRisk === true || isDue(item)
}

function attention(plans: readonly HoldingPlan[]): string {
  const review = plans.filter(needsReview).length
  const due = plans.filter(isDue).length
  const risk = plans.filter((p) => p.atRisk).length
  const pending = plans.filter((p) => p.atRisk === null).length
  const unknown = plans.filter((p) => p.heldDays === null).length
  return [
    review && t('paper.reminders.review', { n: review }),
    due && t('paper.reminders.dueCount', { n: due }),
    risk && t('paper.reminders.riskCount', { n: risk }),
    pending && t('paper.reminders.pending', { n: pending }),
    unknown && t('paper.reminders.unknown', { n: unknown }),
  ]
    .filter(Boolean)
    .join(' · ')
}

export function PlanNotice({ plans, open }: Props & { open: () => void }) {
  if (!plans.length) return null
  const message = attention(plans)
  return (
    <div className={message ? 'plan-notice' : 'plan-notice plan-watching'}>
      <strong>
        <Bell size={16} aria-hidden="true" />
        {t('paper.reminders.home')}
      </strong>
      <span role="status">{message || t('paper.reminders.watching', { n: plans.length })}</span>
      <button className="link" onClick={open}>
        {t('paper.reminders.open')} <ArrowRight size={14} aria-hidden="true" />
      </button>
    </div>
  )
}

function schedule(item: HoldingPlan): string {
  if (item.heldDays === null) return t('paper.reminders.timeMissing')
  const left = item.plan.days - item.heldDays
  if (left === 0) return t('paper.reminders.today')
  return t(left > 0 ? 'paper.reminders.remaining' : 'paper.reminders.overdue', { n: Math.abs(left) })
}

function PlanItem({ item }: { item: HoldingPlan }) {
  const { plan, unrealized, heldDays, time, atRisk } = item
  const excess = unrealized === null ? null : -unrealized - plan.maxLoss
  return (
    <details className="plan-item">
      <summary>
        <span className="plan-stock">
          <strong>
            {item.name}{' '}
            <small>
              {item.code} · {t('paper.reminders.lot', { id: item.id })}
            </small>
          </strong>
          <small>
            {time.slice(0, 10)} ·{' '}
            {t('paper.reminders.shares', { left: item.shares, initial: item.initialShares })}
          </small>
        </span>
        <span className="plan-clock">
          <b className={isDue(item) ? 'plan-flag' : ''}>{schedule(item)}</b>
          <small>
            {heldDays === null
              ? t('paper.reminders.deadline', { date: item.dueDate })
              : t('paper.reminders.elapsed', { held: heldDays, days: plan.days })}
          </small>
        </span>
        <span className="plan-budget">
          <b
            className={
              unrealized === null || unrealized === 0 ? '' : unrealized > 0 ? 'plan-gain' : 'plan-loss'
            }
          >
            {unrealized === null
              ? t('paper.reminders.missing')
              : t('paper.reminders.profit', { value: signed(unrealized / 100) })}
          </b>
          <small>{t('paper.reminders.lossLimit', { value: fmt(plan.maxLoss / 100) })}</small>
        </span>
        <span className="plan-action">
          {atRisk === null ? (
            <b className="plan-wait">{t('paper.reminders.noPrice')}</b>
          ) : (
            atRisk && (
              <b className="plan-flag">
                {excess
                  ? t('paper.reminders.lossExceeded', { value: fmt(excess / 100) })
                  : t('paper.reminders.lossReached')}
              </b>
            )
          )}
          <span>
            <span className="plan-open">{t('paper.reminders.detail')}</span>
            <span className="plan-close">{t('paper.reminders.close')}</span>
            <ChevronDown size={15} aria-hidden="true" />
          </span>
        </span>
      </summary>
      <div className="plan-details">
        <p>
          {t('paper.reminders.filled', { id: item.id, time })} ·{' '}
          {t('paper.reminders.deadline', { date: item.dueDate })}
        </p>
        <p>
          <b>{t('paper.reason')}</b> {plan.reason}
        </p>
        <p>
          <b>{t('paper.invalid')}</b> {plan.invalidation}
        </p>
        <p>{t('paper.reminders.cost', { value: fmt(item.cost / 100) })}</p>
        {atRisk === null && <p>{t('paper.reminders.wait')}</p>}
      </div>
    </details>
  )
}

const SCENES = ['bought', 'due', 'missing'] as const
type Scene = (typeof SCENES)[number]

// The preview runs the same calculation as a real exercise on a disposable ledger.
function preview(scene: Scene): HoldingPlan | undefined {
  const boughtAt = '2026-02-10 10:00:00'
  const time = scene === 'bought' ? boughtAt : '2026-02-11 10:00:00'
  const clock = (timestamp: string) => Date.parse(timestamp.replace(' ', 'T') + '+08:00')
  const candle = { open: 10, high: 10, low: 10, close: 10, volume: 1000 }
  const stock: Stock = {
    code: 'DEMO',
    name: t('paper.reminders.exampleName'),
    sector: 'synthetic',
    bars: [{ ...candle, date: '2026-02-09' }],
    quote: { ...candle, prevClose: 10, time: boughtAt },
  }
  const result = trade(emptyLedger(), stock, 'buy', 100, clock(boughtAt), {
    days: 1,
    maxLoss: 2000,
    reason: t('paper.reminders.sampleReason'),
    invalidation: t('paper.reminders.sampleInvalid'),
  })
  if (!result.ok) return undefined
  const next = { ...stock, quote: { ...candle, prevClose: 10, low: 9.75, close: 9.75, time } }
  const stocks = scene === 'missing' ? [] : [scene === 'bought' ? stock : next]
  return summary(result.book, stocks, clock(time)).plans[0]
}

function PlanExample() {
  const [scene, choose] = useState<Scene>('due')
  const item = preview(scene)
  return (
    <div className="plan-example">
      <div className="plan-example-bar">
        <strong>{t('paper.reminders.preview')}</strong>
        <div role="group" aria-label={t('paper.reminders.choose')}>
          {SCENES.map((key) => (
            <button key={key} type="button" aria-pressed={scene === key} onClick={() => choose(key)}>
              {t('paper.reminders.scenes.' + key)}
            </button>
          ))}
        </div>
      </div>
      {item && <PlanItem item={item} />}
      <p className="plan-note" role="status">
        {t(item ? 'paper.reminders.lesson.' + scene : 'paper.reminders.unavailable')}
      </p>
    </div>
  )
}

export function EmptyPlans({ onStart }: { onStart: (() => void) | null }) {
  const [expanded, show] = useState(false)
  return (
    <section className="panel holding-plans" aria-labelledby="plan-title">
      <div className="plan-intro">
        <div>
          <h2 id="plan-title">
            <CalendarClock size={18} className="blue" aria-hidden="true" />
            {t('paper.reminders.title')}
            <small>{t('paper.reminders.empty')}</small>
          </h2>
          <p>{t('paper.reminders.startHint')}</p>
        </div>
        <div className="plan-tools">
          <button type="button" className="btn" aria-expanded={expanded} onClick={() => show(!expanded)}>
            {t(expanded ? 'paper.reminders.hideExample' : 'paper.reminders.showExample')}
          </button>
          {onStart && (
            <button type="button" className="btn primary-btn" onClick={onStart}>
              {t('paper.reminders.start')} <ArrowRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      {expanded && <PlanExample />}
    </section>
  )
}

export function HoldingPlans({ plans }: Props) {
  const [onlyReview, setOnlyReview] = useState(false)
  const listed = (onlyReview ? plans.filter(needsReview) : [...plans]).sort(
    (a, b) => a.dueDate.localeCompare(b.dueDate) || a.id - b.id,
  )
  return (
    <section className="panel holding-plans" aria-labelledby="plan-title">
      <header className="panel-head">
        <h2 id="plan-title">
          <CalendarClock size={18} className="blue" aria-hidden="true" />
          {t('paper.reminders.title')}
          <small>{t('paper.reminders.total', { n: plans.length })}</small>
        </h2>
        <span role="status">{attention(plans)}</span>
        <label>
          <input type="checkbox" checked={onlyReview} onChange={(e) => setOnlyReview(e.target.checked)} />
          {t('paper.reminders.only')}
        </label>
      </header>
      <div className={listed.length > 3 ? 'plan-list plan-scroll' : 'plan-list'}>
        {listed.map((item) => (
          <PlanItem item={item} key={item.id} />
        ))}
        {!listed.length && <p className="hint">{t('paper.reminders.none')}</p>}
      </div>
      <p className="plan-note">{t('paper.reminders.note')}</p>
    </section>
  )
}
