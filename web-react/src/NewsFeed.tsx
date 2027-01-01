import { useState } from 'react'
import { Radio, ChevronRight, Info, Search } from 'lucide-react'
import { t } from './i18n'
import { Modal } from './Modal'
import { highlightedText, newsKey, sourceKey, type Direction, type Flash } from './news-rules'
import type { News } from './types'
import './news-detail.css'

type Filter = 'all' | 'major' | 'ordinary' | Direction
interface NewsProps {
  items: Flash[]
  today: string
  demo: boolean
  more?: () => void
}
function Tags({ row }: { row: Flash }) {
  return (
    <>
      <span className={'badge ' + (row.major ? 'major' : 'ordinary')}>
        {t(row.major ? 'news.major' : 'news.ordinary')}
      </span>
      <span className={'badge ' + row.direction}>{t('news.' + row.direction)}</span>
    </>
  )
}

function Evidence({ row }: { row: Flash }) {
  const { positive, negative } = row.evidence
  const flagged = [
    ...new Set(row.sources.filter((source) => source.important).map((source) => source.source)),
  ]
  return (
    <section className="news-evidence">
      <h3>{t('news.evidence')}</h3>
      {row.direction === 'pending' && (
        <p>{t(positive.length && negative.length ? 'news.conflict' : 'news.pendingReason')}</p>
      )}
      {row.direction === 'neutral' && <p>{t('news.neutralReason')}</p>}
      <dl>
        {(['rumor', 'negation', 'positive', 'negative', 'importance'] as const).map((kind) =>
          row.evidence[kind].length ? (
            <div key={kind}>
              <dt>{t('news.' + kind)}</dt>
              <dd>{row.evidence[kind].join('、')}</dd>
            </div>
          ) : null,
        )}
      </dl>
      {!!flagged.length && <p>{t('news.sourceFlag', { sources: flagged.join('、') })}</p>}
      {!row.major && <p>{t('news.ordinaryReason')}</p>}
    </section>
  )
}

function Source({ item, title }: { item: News; title: string }) {
  return (
    <article className="news-source">
      <div className="stamp">
        <strong>{item.source}</strong>
        {item.important && <span className="badge major">{t('news.marked')}</span>}
      </div>
      {item.title !== title && <p>{item.title}</p>}
      <dl>
        <div>
          <dt>{t('news.clock')}</dt>
          <dd>
            <time className="published" dateTime={item.time.replace(' ', 'T') + '+08:00'}>
              {item.time}
            </time>
          </dd>
        </div>
        <div>
          <dt>{t('news.received')}</dt>
          <dd>
            {item.receivedAt ? (
              <time className="received" dateTime={item.receivedAt.replace(' ', 'T') + '+08:00'}>
                {item.receivedAt}
              </time>
            ) : (
              t('news.noReceipt')
            )}
          </dd>
        </div>
      </dl>
      {item.receivedAt && item.receivedAt < item.time && <p>{t('news.clockMismatch')}</p>}
    </article>
  )
}

function NewsDetail({ row, demo }: { row: Flash; demo: boolean }) {
  return (
    <div className="dialog-body news-detail">
      <div className="stamp">
        <Tags row={row} />
        {row.source}
      </div>
      <p className="story">
        {highlightedText(row.title).map(({ start, text, marked }) =>
          marked ? <mark key={start}>{text}</mark> : text,
        )}
      </p>
      <Evidence row={row} />
      <h3>{t('news.sourceTitle')}</h3>
      {row.sources.map((item) => (
        <Source item={item} title={row.title} key={sourceKey(item)} />
      ))}
      <small>{t(demo ? 'news.demoTimes' : 'news.timestamps')}</small>
      <small>{t('news.note')}</small>
    </div>
  )
}

export function NewsFeed({ items, today, demo, more }: NewsProps) {
  const [filter, select] = useState<Filter>('all'),
    [query, search] = useState('')
  const [selected, open] = useState<Flash | null>(null),
    [info, explain] = useState(false)
  const detail = selected && (items.find((item) => newsKey(item) === newsKey(selected)) ?? selected)
  const tabs: Filter[] = more
    ? ['all', 'major', 'good', 'bad']
    : ['all', 'major', 'ordinary', 'good', 'bad', 'neutral', 'pending']
  const term = query.trim()
  const rows = items.filter(
    (row) =>
      (filter === 'all' ||
        filter === row.direction ||
        (filter === 'major' && row.major) ||
        (filter === 'ordinary' && !row.major)) &&
      row.sources.some((item) => item.title.includes(term) || item.source.includes(term)),
  )
  return (
    <section className={'panel news ' + (more ? '' : 'full-news')}>
      <header className="panel-head">
        <h2>
          <Radio className="blue" size={20} />
          {t(more ? 'news.title' : 'nav.4')}
        </h2>
        {more ? (
          <button className="icon" onClick={more} aria-label={t('news.more')}>
            <ChevronRight size={18} />
          </button>
        ) : (
          <button className="muted btn" onClick={() => explain(true)}>
            <Info size={15} />
            {t('news.explain')}
          </button>
        )}
      </header>
      <div className="news-filter">
        <div className="filters">
          {tabs.map((tab) => (
            <button
              key={tab}
              className={filter === tab ? 'active' : ''}
              onClick={() => select(tab)}
              aria-pressed={filter === tab}
            >
              {t('news.' + tab)}
            </button>
          ))}
        </div>
        {!more && (
          <label className="search">
            <Search size={16} />
            <input
              value={query}
              placeholder={t('news.filter')}
              aria-label={t('news.filter')}
              onChange={(e) => search(e.target.value)}
            />
          </label>
        )}
      </div>
      <div className="news-items scroll">
        {rows.map((row) => (
          <button
            className={'flash ' + (row.major ? 'key-news' : '')}
            key={newsKey(row)}
            onClick={() => open(row)}
          >
            <span className="stamp">
              <time>{row.time.startsWith(today) ? row.time.slice(11) : row.time.slice(5, 16)}</time>
              <Tags row={row} />
              {!more && (
                <small>
                  {row.sources.length > 1 ? t('news.many', { n: row.sources.length }) : row.source}
                </small>
              )}
            </span>
            <span className="headline">{row.title}</span>
          </button>
        ))}
        {!rows.length && <p className="hint">{t('news.empty')}</p>}
      </div>
      {detail && (
        <Modal title={t('news.detail')} onClose={() => open(null)}>
          <NewsDetail row={detail} demo={demo} />
        </Modal>
      )}
      {info && (
        <Modal title={t('news.explain')} onClose={() => explain(false)}>
          <div className="dialog-body">{t('news.method')}</div>
        </Modal>
      )}
    </section>
  )
}
