import { useState } from 'react'
import { Radio, ChevronRight, Info, Search } from 'lucide-react'
import { t } from './i18n'
import { Modal } from './Modal'
import type { Flash } from './market'

type Filter = 'all' | 'major' | 'good' | 'bad' | 'ordinary' | 'neutral'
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
export function NewsFeed({ items, today, more }: { items: Flash[]; today: string; more?: () => void }) {
  const [filter, select] = useState<Filter>('all'),
    [query, search] = useState('')
  const [detail, open] = useState<Flash | null>(null),
    [info, explain] = useState(false)
  const tabs: Filter[] = more
    ? ['all', 'major', 'good', 'bad']
    : ['all', 'major', 'ordinary', 'good', 'bad', 'neutral']
  const rows = items.filter(
    (row) =>
      (filter === 'all' ||
        filter === row.direction ||
        (filter === 'major' && row.major) ||
        (filter === 'ordinary' && !row.major)) &&
      (row.title + row.source).includes(query.trim()),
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
          <button className={'flash ' + (row.major ? 'key-news' : '')} key={row.id} onClick={() => open(row)}>
            <span className="stamp">
              <time>{row.time.startsWith(today) ? row.time.slice(11) : row.time.slice(5, 16)}</time>
              <Tags row={row} />
              {!more && <small>{row.source}</small>}
            </span>
            <span className="headline">{row.title}</span>
          </button>
        ))}
        {!rows.length && <p className="hint">{t('news.empty')}</p>}
      </div>
      {detail && (
        <Modal title={t('news.detail')} onClose={() => open(null)}>
          <div className="dialog-body">
            <div className="stamp">
              <time>{detail.time}</time>
              <Tags row={detail} />
            </div>
            <p className="story">{detail.title}</p>
            <p>
              {t('news.source')} · {detail.source}
            </p>
            <small>{t('news.method')}</small>
          </div>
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
