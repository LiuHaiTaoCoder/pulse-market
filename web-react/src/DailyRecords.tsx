import { useState } from 'react'
import {
  ArrowLeft,
  BookMarked,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  FastForward,
  History,
} from 'lucide-react'
import { t } from './i18n'
import { COLOR, fmt, pct, signed } from './market'
import { matchChange, summarizeDay, type DailyEntry, type DailyRecord } from './daily-records'
import type { RecordFeed } from './use-daily-records'
import './daily-records.css'

interface Props {
  feed: RecordFeed
  demo: boolean
  advance: () => void
  canAdvance: boolean
  back: () => void
}

function why(entry: DailyEntry): string {
  if (!entry.driver) return t(entry.position === null ? 'rankingHelp.unranked' : 'daily.neutral')
  const value =
    entry.driver === 'volumeRatio' ? t('daily.unit', { n: fmt(entry.value) }) : fmt(entry.value) + '%'
  return t('daily.signal', {
    name: t('guide.factor.' + entry.driver),
    value,
    impact: t(entry.effect === 'up' ? 'guide.push' : 'guide.pull'),
  })
}

function fields(entry: DailyEntry): string[] {
  const change = matchChange(entry)
  return [
    entry.name + ' ' + entry.code,
    entry.position?.toString() ?? '—',
    fmt(entry.close),
    entry.result === null ? '—' : fmt(entry.result),
    change === null ? t(entry.revised ? 'daily.revision' : 'daily.pending') : pct(change),
    why(entry),
  ]
}

function Report({ day, demo }: { day: DailyRecord; demo: boolean }) {
  const [whole, expand] = useState(false)
  const { top, up, down, flat, checked, pending, average, baseline, rate, poolCount, difference } =
    summarizeDay(day)
  const columns = ['code', 'rank', 'close', 'result', 'move', 'why'].map((k) => t('daily.' + k))
  const count = day.entries.length
  const metrics = [
    { key: 'hit', value: rate === null ? '—' : fmt(rate) + '%', note: t('daily.hits', { up, down, flat }) },
    {
      key: 'mean',
      value: average === null ? '—' : pct(average),
      note: t('daily.verified', { checked, total: top.length }),
      tone: COLOR(average ?? 0),
    },
    {
      key: 'base',
      value: baseline === null ? '—' : pct(baseline),
      note: t('daily.pool', { n: poolCount, total: count }),
      tone: COLOR(baseline ?? 0),
    },
    {
      key: 'edge',
      value: difference === null ? '—' : t('daily.points', { value: signed(difference) }),
      tone: COLOR(difference ?? 0),
      note: t(
        count === top.length
          ? 'daily.noComparison'
          : difference === null
            ? 'daily.incomplete'
            : 'daily.direction',
      ),
    },
  ]
  const time = new Date(Date.parse(day.observed) + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ')
  const model = t('daily.model', {
    model: t(day.model === 'logistic' ? 'rank.model' : 'rank.fallback'),
    version: day.version,
    count,
  })
  const next = day.next ? t('daily.next', { date: day.next }) : t('daily.wait')
  const saved = t('daily.saved', { time })
  const report = () => {
    const text = [
      t('daily.title') + ' · ' + t(demo ? 'demo' : 'live'),
      t('daily.summary', { date: day.date }) + ' · ' + next,
      saved,
      model,
      ...metrics.map((m) => [t('daily.' + m.key), m.value, m.note].join('  ')),
      t('daily.countNote', { n: checked, pending }),
      '',
      t('daily.list'),
      columns.join('  '),
      ...top.map((e) => fields(e).join('  ')),
      '',
      t('daily.entire', { n: count }),
      columns.join('  '),
      ...day.entries.map((e) => fields(e).join('  ')),
      '',
      t('daily.rules'),
      t('daily.dates'),
      demo ? t('daily.training') : '',
    ].join('\n')
    const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'pulse-verification-' + day.date + '.txt'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <>
      <section className="panel daily-result">
        <header className="panel-head">
          <h2>
            <BookMarked size={18} className="blue" />
            {t('daily.summary', { date: day.date })}
          </h2>
          <button className="btn" onClick={report}>
            <Download size={15} />
            {t('daily.export')}
          </button>
        </header>
        <div className="daily-meta">
          <span className={pending ? 'badge major' : 'badge neutral'}>{next}</span>
          <span>{saved}</span>
          <span>{model}</span>
        </div>
        <div className="stats">
          {metrics.map((m) => (
            <div key={m.key}>
              <span>{t('daily.' + m.key)}</span>
              <strong className={m.tone}>{m.value}</strong>
              <small>{m.note}</small>
            </div>
          ))}
        </div>
        <p className="hint" role="status">
          {t('daily.countNote', { n: checked, pending })}{' '}
          {pending === 0 && day.next && t('daily.verifiedNote', { date: day.next })}
        </p>
      </section>
      <section className="panel daily-list">
        <header className="panel-head">
          <h2>{t(whole ? 'daily.poolHeading' : 'daily.list')}</h2>
          {count > top.length && (
            <button className="link" aria-pressed={whole} onClick={() => expand((v) => !v)}>
              {t(whole ? 'daily.hide' : 'daily.entire', { n: count })}
            </button>
          )}
        </header>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {columns.map((col) => (
                  <th key={col}>{col}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(whole ? day.entries : top).map((e) => {
                const row = fields(e)
                return (
                  <tr key={e.code}>
                    <td>
                      <b>{e.name}</b> <small>{e.code}</small>
                    </td>
                    {row.slice(1).map((value, i) => (
                      <td
                        key={columns[i + 1]}
                        data-label={columns[i + 1]}
                        className={i === 3 ? COLOR(matchChange(e) ?? 0) : undefined}
                      >
                        {value}
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="hint">
          {t('daily.rules')} {t('daily.dates')}
        </p>
      </section>
    </>
  )
}

export function DailyRecords({ feed, demo, advance, canAdvance, back }: Props) {
  const { days, enabled, problem, paused, partial } = feed
  const [selected, select] = useState('')
  const chosen =
    days.find((d) => d.date === selected) ?? [...days].reverse().find((d) => !!d.next) ?? days.at(-1)
  const index = chosen ? days.indexOf(chosen) : -1
  return (
    <div className="reports daily">
      <header className="report-top">
        <h2>
          <History size={22} />
          {t('daily.title')}
        </h2>
        <div className="actions">
          <button className="btn" onClick={back}>
            <ArrowLeft size={15} />
            {t('daily.back')}
          </button>
          {demo && (
            <button
              className="btn primary-btn"
              disabled={!canAdvance}
              onClick={() => {
                if (chosen) select(days.at(-1)!.date)
                advance()
              }}
            >
              <FastForward size={15} />
              {t('paper.nextDay')}
            </button>
          )}
        </div>
      </header>
      <section className="panel daily-control">
        <div className="daily-toolbar">
          <div>
            <h2>{t('daily.total', { n: days.length })}</h2>
            <p>
              {t('daily.intro')} {t(demo ? 'daily.demo' : 'daily.live')}
            </p>
          </div>
          <button className={enabled ? 'btn' : 'btn primary-btn'} disabled={!!problem} onClick={feed.toggle}>
            {t(enabled ? 'daily.disable' : 'daily.enable')}
          </button>
        </div>
        {problem ? (
          <div role="alert" className="warning">
            {t('daily.' + problem)}{' '}
            <button className="link" onClick={feed.retry}>
              {t('retry')}
            </button>
          </div>
        ) : (
          (!enabled || paused || partial) && (
            <p role="status" className="warning">
              {t(!enabled ? 'daily.inactive' : paused ? 'daily.paused' : 'daily.partial')}
            </p>
          )
        )}
        {chosen && (
          <div className="daily-dates">
            <button
              className="btn"
              aria-label={t('daily.older')}
              disabled={index < 1}
              onClick={() => select(days[index - 1]!.date)}
            >
              <ChevronLeft size={16} />
            </button>
            <label className="calendar">
              <CalendarDays size={16} />
              {t('daily.select')}
              <select
                aria-label={t('daily.select')}
                value={chosen.date}
                onChange={(e) => select(e.target.value)}
              >
                {[...days].reverse().map((d) => (
                  <option key={d.date} value={d.date}>
                    {d.date}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="btn"
              aria-label={t('daily.newer')}
              disabled={index === days.length - 1}
              onClick={() => select(days[index + 1]!.date)}
            >
              <ChevronRight size={16} />
            </button>
            {index !== days.length - 1 && (
              <button className="link" onClick={() => select(days.at(-1)!.date)}>
                {t('daily.latest')}
              </button>
            )}
          </div>
        )}
      </section>
      {chosen ? (
        <Report key={chosen.date} day={chosen} demo={demo} />
      ) : (
        <section className="panel">
          <header className="panel-head">
            <h2>{t('daily.empty')}</h2>
          </header>
          <p className="hint">{t(enabled ? 'daily.emptyHint' : 'daily.start')}</p>
        </section>
      )}
      {demo && <p className="hint">{t('daily.training')}</p>}
    </div>
  )
}
