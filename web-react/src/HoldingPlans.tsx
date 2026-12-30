import { useState } from 'react'
import { ArrowRight, Bell, CalendarClock, ChevronDown } from 'lucide-react'
import { t } from './i18n'
import { fmt, signed } from './market'
import type { HoldingPlan } from './paper'
import './holding-plans.css'

interface Props {
  plans: readonly HoldingPlan[]
}

function needsReview(item: HoldingPlan): boolean {
  return item.atRisk === true || (item.heldDays !== null && item.heldDays >= item.plan.days)
}

function attention(plans: readonly HoldingPlan[]): string {
  const review = plans.filter(needsReview).length
  const pending = plans.filter((p) => p.atRisk === null).length
  const unknown = plans.filter((p) => p.heldDays === null).length
  return [
    review && t('paper.reminders.review', { n: review }),
    pending && t('paper.reminders.pending', { n: pending }),
    unknown && t('paper.reminders.unknown', { n: unknown }),
  ]
    .filter(Boolean)
    .join(' · ')
}

export function PlanNotice({ plans, open }: Props & { open: () => void }) {
  const message = attention(plans)
  if (!message) return null
  return (
    <div className="plan-notice">
      <strong>
        <Bell size={16} aria-hidden="true" />
        {t('paper.reminders.home')}
      </strong>
      <span role="status">{message}</span>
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
          <b className={heldDays !== null && heldDays >= plan.days ? 'plan-flag' : ''}>{schedule(item)}</b>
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
