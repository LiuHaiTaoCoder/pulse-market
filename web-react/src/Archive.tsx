import { useEffect, useState } from 'react'
import { z } from 'zod'
import { ArrowLeft, ArrowRight, Search, ScanLine } from 'lucide-react'
import { t } from './i18n'
import { FRAME, STOCK } from './feed'
import { fmt, pct, COLOR } from './market'
import { StockChart } from './StockChart'
import { Modal } from './Modal'

const CODE = z.string().regex(/^\d{6}\.(SH|SZ|BJ)$/)
const SCREEN = z
  .object({
    date: z.iso.date(),
    total: z.number().int().nonnegative(),
    eligible: z.number().int().nonnegative(),
    rows: z
      .array(
        z.object({
          code: CODE,
          score: z.number().min(0).max(100.00001),
          momentum: z.number(),
          trend: z.number(),
          volatility: z.number().nonnegative(),
          volumeRatio: z.number().positive(),
        }),
      )
      .max(10000),
  })
  .refine((s) => s.eligible === s.rows.length && s.total >= s.eligible)
const PAGE_SIZE = 30

function useArchiveData<T>(path: string, schema: z.ZodType<T>) {
  const [attempt, retry] = useState(0)
  const [state, set] = useState<{ data?: T; error?: boolean }>({})
  useEffect(() => {
    const abort = new AbortController()
    async function read() {
      try {
        const res = await fetch('/api/v1/' + path, {
          cache: 'no-store',
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(90000)]),
        })
        if (!res.ok) throw new Error()
        const frame = FRAME.parse(await res.json())
        if (frame.code !== 0) throw new Error()
        const data = schema.parse(frame.data)
        if (!abort.signal.aborted) set({ data })
      } catch {
        if (!abort.signal.aborted) set({ error: true })
      }
    }
    void read()
    return () => abort.abort()
  }, [path, attempt, schema])
  return {
    ...state,
    retry: () => {
      set({})
      retry((n) => n + 1)
    },
  }
}
function ArchivedStock({ code }: { code: string }) {
  const { data, error } = useArchiveData('stocks/' + code, STOCK)
  if (error || (data && data.code !== code)) return <p className="hint">{t('archive.missing')}</p>
  if (!data) return <p className="hint">{t('archive.loading')}</p>
  const { name, sector, bars } = data
  return (
    <div className="archived">
      <StockChart stock={{ code, name, sector, bars }} demo={false} starred={false} now={0} />
    </div>
  )
}

export function Archive() {
  const { data, error, retry } = useArchiveData('screens', SCREEN)
  const [page, go] = useState(0),
    [query, search] = useState(''),
    [code, open] = useState('')
  const pages = Math.max(1, Math.ceil((data?.rows.length ?? 0) / PAGE_SIZE))
  const start = page * PAGE_SIZE
  return (
    <section className="panel report">
      <div className="panel-head">
        <h2>
          <ScanLine className="blue" />
          {t('archive.title')}
        </h2>
        <form
          className="archive-query"
          onSubmit={(event) => {
            event.preventDefault()
            if (CODE.safeParse(query).success) open(query)
          }}
        >
          <input
            required
            aria-label={t('archive.code')}
            pattern="[0-9]{6}[.](SH|SZ|BJ)"
            placeholder={t('archive.query')}
            value={query}
            onChange={(event) => search(event.target.value.trim().toUpperCase())}
          />
          <button className="btn primary-btn" type="submit">
            <Search size={15} />
            {t('archive.search')}
          </button>
        </form>
      </div>
      {error ? (
        <div className="hint">
          {t('archive.failed')}{' '}
          <button className="link" onClick={retry}>
            {t('retry')}
          </button>
        </div>
      ) : !data ? (
        <p className="hint">{t('archive.loading')}</p>
      ) : (
        <>
          <div className="hint">
            <b>{t('archive.coverage', { date: data.date, total: data.total, eligible: data.eligible })}</b>
            <p>{t('archive.explain')}</p>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {[
                    'rank.index',
                    'archive.code',
                    'rank.score',
                    'rank.momentum',
                    'rank.volume',
                    'rank.volatility',
                    'rank.trend',
                  ].map((k) => (
                    <th key={k}>{t(k)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.slice(start, start + PAGE_SIZE).map((r, i) => (
                  <tr key={r.code}>
                    <td>{start + i + 1}</td>
                    <td>
                      <button className="stock-link blue" onClick={() => open(r.code)}>
                        {r.code}
                      </button>
                    </td>
                    <td>
                      <b>{fmt(r.score)}</b>
                    </td>
                    <td className={COLOR(r.momentum)}>{pct(r.momentum)}</td>
                    <td>{fmt(r.volumeRatio)}</td>
                    <td>{fmt(r.volatility)}%</td>
                    <td className={COLOR(r.trend)}>{pct(r.trend)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!data.eligible && <p className="hint">{t('rank.empty')}</p>}
          <div className="panel-head">
            <button
              className="btn"
              disabled={!page}
              onClick={() => {
                go(page - 1)
                window.scrollTo(0, 0)
              }}
            >
              <ArrowLeft size={14} />
              {t('archive.previous')}
            </button>
            <small>{t('archive.paging', { p: page + 1, n: pages })}</small>
            <button
              className="btn"
              disabled={page + 1 >= pages}
              onClick={() => {
                go(page + 1)
                window.scrollTo(0, 0)
              }}
            >
              {t('archive.next')}
              <ArrowRight size={14} />
            </button>
          </div>
        </>
      )}
      {code && (
        <Modal title={t('archive.open')} wide onClose={() => open('')}>
          <ArchivedStock key={code} code={code} />
        </Modal>
      )}
    </section>
  )
}
