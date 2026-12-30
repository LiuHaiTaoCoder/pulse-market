import { useState } from 'react'
import { FolderOpen, Plus, StarOff } from 'lucide-react'
import { MAX_NAME, type FavoriteCollection } from './favorites'
import { Modal } from './Modal'
import { t } from './i18n'
import type { Stock } from './types'
import './favorites.css'

interface Props {
  collection: FavoriteCollection
  stocks: Stock[]
  scope: string
  filter: (scope: string) => void
}

function Manager({ collection, stocks, scope }: Omit<Props, 'filter'>) {
  const { stars, groups, saved, issue, change } = collection
  const [id, select] = useState(Number(scope))
  const [name, setName] = useState('')
  const [confirm, ask] = useState<'disable' | 'clear' | null>(null)
  const [editing, setEditing] = useState<{ id: number; name: string; remove: boolean } | null>(null)
  const group = groups.find((g) => g.id === id) ?? groups[0]
  const active = group?.id === editing?.id ? editing : null
  const names = new Map(stocks.map((s) => [s.code, s.name]))
  const corrupt = issue === 'corrupt'
  return (
    <div className="favorites-manager">
      <section className="favorites-store">
        <label>
          <input
            type="checkbox"
            checked={saved}
            disabled={corrupt || issue === 'storage'}
            onChange={() => (saved ? ask('disable') : void change({ type: 'enable' }))}
          />
          {t('favorites.store')}
        </label>
        <p>{t('favorites.privacy')}</p>
        {issue && (
          <p className="favorites-message" role="status">
            {t('favorites.' + issue)}
          </p>
        )}
        {confirm === 'disable' && saved && (
          <div className="favorites-confirm">
            <p>{t('favorites.disableNote')}</p>
            <button
              className="btn"
              onClick={() => {
                void change({ type: 'disable' })
                ask(null)
              }}
            >
              {t('favorites.disable')}
            </button>
            <button className="link" onClick={() => ask(null)}>
              {t('favorites.cancel')}
            </button>
          </div>
        )}
      </section>
      {!corrupt && (
        <>
          <form
            className="favorites-form"
            onSubmit={async (e) => {
              e.preventDefault()
              if (await change({ type: 'create', name })) {
                select(collection.nextId)
                setName('')
                setEditing(null)
              }
            }}
          >
            <input
              aria-label={t('favorites.newName')}
              type="text"
              value={name}
              placeholder={t('favorites.example')}
              maxLength={MAX_NAME}
              required
              onChange={(e) => setName(e.target.value)}
            />
            <button className="btn primary-btn" type="submit">
              <Plus size={15} />
              {t('favorites.create')}
            </button>
          </form>
          {group && (
            <div className="favorites-group">
              <div className="favorites-form">
                <select
                  aria-label={t('favorites.group')}
                  value={group.id}
                  onChange={(e) => {
                    select(Number(e.target.value))
                    setEditing(null)
                  }}
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
                <button
                  className="link"
                  onClick={() => setEditing({ id: group.id, name: group.name, remove: false })}
                >
                  {t('favorites.rename')}
                </button>
                <button
                  className="link"
                  onClick={() => setEditing({ id: group.id, name: group.name, remove: true })}
                >
                  {t('favorites.remove')}
                </button>
              </div>
              {active &&
                (active.remove ? (
                  <div className="favorites-confirm">
                    <p>{t('favorites.keep', { name: group.name })}</p>
                    <button
                      className="btn"
                      onClick={() => {
                        void change({ type: 'delete', id: group.id })
                        setEditing(null)
                      }}
                    >
                      {t('favorites.confirmRemove')}
                    </button>
                    <button className="link" onClick={() => setEditing(null)}>
                      {t('favorites.cancel')}
                    </button>
                  </div>
                ) : (
                  <form
                    className="favorites-form"
                    onSubmit={async (e) => {
                      e.preventDefault()
                      if (await change({ type: 'rename', id: group.id, name: active.name })) setEditing(null)
                    }}
                  >
                    <input
                      aria-label={t('favorites.name')}
                      value={active.name}
                      type="text"
                      required
                      maxLength={MAX_NAME}
                      onChange={(e) => setEditing({ ...active, name: e.target.value })}
                    />
                    <button className="btn" type="submit">
                      {t('favorites.saveName')}
                    </button>
                    <button className="link" type="button" onClick={() => setEditing(null)}>
                      {t('favorites.cancel')}
                    </button>
                  </form>
                ))}
            </div>
          )}
          <section>
            <h3>{t('favorites.count', { n: stars.length })}</h3>
            <p>{t(!stars.length ? 'favorites.noStocks' : group ? 'favorites.tip' : 'favorites.noGroup')}</p>
            <div className="favorites-members">
              {stars.map((code) => (
                <div key={code}>
                  <label>
                    {group && (
                      <input
                        type="checkbox"
                        aria-label={t('favorites.member', { code })}
                        checked={group.codes.includes(code)}
                        onChange={() => void change({ type: 'member', id: group.id, code })}
                      />
                    )}
                    <span>
                      {names.get(code) ?? t('favorites.missing')} <small>{code}</small>
                    </span>
                  </label>
                  <button
                    className="icon"
                    aria-label={t('favorites.unstar', { code })}
                    title={t('favorites.unstar', { code })}
                    onClick={() => collection.toggle(code)}
                  >
                    <StarOff size={16} />
                  </button>
                </div>
              ))}
            </div>
          </section>
          <p>{t('favorites.scope')}</p>
        </>
      )}
      {(stars.length > 0 || groups.length > 0 || saved || corrupt) &&
        (confirm === 'clear' ? (
          <div className="favorites-confirm">
            <p>{t('favorites.clearNote')}</p>
            <button
              className="btn"
              onClick={() => {
                void change({ type: 'clear' })
                ask(null)
                setEditing(null)
              }}
            >
              {t('favorites.confirmClear')}
            </button>
            <button className="link" onClick={() => ask(null)}>
              {t('favorites.cancel')}
            </button>
          </div>
        ) : (
          <button className="link" onClick={() => ask('clear')}>
            {t('favorites.clear')}
          </button>
        ))}
    </div>
  )
}

export function FavoritesPanel({ collection, stocks, scope, filter }: Props) {
  const [open, setOpen] = useState(false)
  const { groups, issue, saved, stars } = collection
  const group = groups.find((g) => String(g.id) === scope)
  const absent = (group?.codes ?? stars).filter((code) => !stocks.some((s) => s.code === code)).length
  return (
    <>
      <div className="favorites-bar">
        <select value={scope} aria-label={t('favorites.filter')} onChange={(e) => filter(e.target.value)}>
          <option value="all">{t('favorites.all')}</option>
          <option value="stars">{t('favorites.stars')}</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
        <small>{t(saved ? 'favorites.saved' : 'favorites.session')}</small>
        <button className="link" onClick={() => setOpen(true)}>
          <FolderOpen size={16} />
          {t('favorites.manage')}
        </button>
      </div>
      {!open && issue && (
        <p className="favorites-message" role="status">
          {t('favorites.' + issue)}
        </p>
      )}
      {absent > 0 && <p className="favorites-message">{t('favorites.absent', { n: absent })}</p>}
      {open && (
        <Modal title={t('favorites.title')} onClose={() => setOpen(false)}>
          <Manager stocks={stocks} scope={scope} collection={collection} />
        </Modal>
      )}
    </>
  )
}
