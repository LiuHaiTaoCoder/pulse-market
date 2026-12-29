import { AlertCircle } from 'lucide-react'
import { t } from './i18n'
import type { Stock } from './types'

interface MissingStockProps {
  code: string
  stocks: Stock[]
  choose: (code: string) => void
}
export function MissingStock({ code, stocks, choose }: MissingStockProps) {
  return (
    <section className="panel report missing-stock">
      <h2 role="status">
        <AlertCircle size={19} />
        {t('monitor.missing', { code })}
      </h2>
      <p>{t('monitor.wait')}</p>
      <select
        className="btn"
        aria-label={t('guide.choose')}
        value={code}
        onChange={(event) => choose(event.target.value)}
      >
        <option value={code} disabled>
          {t('monitor.option', { code })}
        </option>
        {stocks.map((stock) => (
          <option key={stock.code} value={stock.code}>
            {stock.name} {stock.code}
          </option>
        ))}
      </select>
    </section>
  )
}
