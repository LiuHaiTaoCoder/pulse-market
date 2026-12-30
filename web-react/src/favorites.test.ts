import { describe, expect, it } from 'vitest'
import { externalUpdate, favoritesKey, readFavorites, updateFavorites } from './favorites'

const DEMO = favoritesKey(true)
const LIVE = favoritesKey(false)
type Action = Parameters<typeof updateFavorites>[1]
function setup() {
  const entries = new Map<string, string>()
  const area = {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, value)
    },
    removeItem: (key: string) => {
      entries.delete(key)
    },
  }
  function client(key = DEMO) {
    let state = readFavorites(area.getItem(key))
    return {
      read: () => state,
      save(action: Action) {
        state = updateFavorites(state, action, key, () => area)
        return state
      },
    }
  }
  return { area, entries, client }
}

describe('optional favorites and groups', () => {
  it('keeps stars and groups in memory by default, persisting only on explicit opt-in per feed', () => {
    const { entries, client } = setup()
    const tab = client()
    tab.save({ type: 'toggle', code: 'S1' })
    tab.save({ type: 'create', name: '  Demo  ' })
    tab.save({ type: 'member', id: 1, code: 'S1' })
    expect(entries.size).toBe(0)
    expect(client().read().book.stars).toEqual([])
    tab.save({ type: 'enable' })
    expect(client().read().book.groups).toEqual([{ id: 1, name: 'Demo', codes: ['S1'] }])
    expect(client(LIVE).read().book.stars).toEqual([])
    const other = client(LIVE)
    other.save({ type: 'enable' })
    other.save({ type: 'toggle', code: 'S2' })
    expect(client().read().book.stars).toEqual(['S1'])
    const memory = tab.save({ type: 'disable' })
    expect(memory.book.stars).toEqual(['S1'])
    expect(entries.has(DEMO)).toBe(false)
    expect(client(LIVE).read().book.stars).toEqual(['S2'])
  })

  it('keeps a star on membership removal and group deletion, clearing all its memberships on unstar', () => {
    const tab = setup().client()
    for (const name of ['one', 'two', 'three']) tab.save({ type: 'create', name })
    expect(tab.save({ type: 'member', code: 'S', id: 2 }).issue).toBe('changed')
    tab.save({ type: 'toggle', code: 'S' })
    for (const id of [1, 2, 3]) tab.save({ type: 'member', code: 'S', id })
    tab.save({ type: 'member', code: 'S', id: 1 })
    const after = tab.save({ type: 'delete', id: 2 }).book
    expect(after.stars).toEqual(['S'])
    expect(after.groups.map((g) => g.codes)).toEqual([[], ['S']])
    expect(tab.save({ type: 'rename', id: 3, name: 'Changed' }).book.groups[1]!.name).toBe('Changed')
    const removed = tab.save({ type: 'toggle', code: 'S' }).book
    expect(removed.groups.map((g) => g.codes)).toEqual([[], []])
    expect(removed.stars).toEqual([])
    expect(after.groups[1]!.codes).toEqual(['S'])
  })

  it('rejects empty, lengthy or duplicate names and stale group IDs', () => {
    const tab = setup().client()
    tab.save({ type: 'create', name: 'Test' })
    for (const name of [' ', 'a'.repeat(25)]) expect(tab.save({ type: 'create', name }).issue).toBe('invalid')
    expect(tab.save({ type: 'create', name: ' TEST ' }).issue).toBe('duplicate')
    tab.save({ type: 'create', name: 'Other' })
    expect(tab.save({ type: 'rename', id: 2, name: 'test' }).issue).toBe('duplicate')
    expect(tab.save({ type: 'delete', id: 6 }).issue).toBe('changed')
    expect(tab.read().book.groups.map((g) => g.name)).toEqual(['Test', 'Other'])
  })

  it('rejects corrupt, duplicate or inconsistent saved entries without overwriting them', () => {
    const book = { version: 1, nextId: 2, stars: ['S1'], groups: [{ id: 1, name: 'demo', codes: ['S1'] }] }
    for (const changes of [
      { version: 2 },
      { stars: [] },
      { stars: ['S1', 'S1'] },
      { nextId: 1 },
      { groups: [...book.groups, ...book.groups] },
      { other: 0 },
    ]) {
      expect(readFavorites(JSON.stringify({ ...book, ...changes })).issue).toBe('corrupt')
    }
    const { client, entries } = setup()
    entries.set(DEMO, 'bad')
    const tab = client()
    expect(tab.save({ type: 'toggle', code: 'S' }).issue).toBe('corrupt')
    expect(entries.get(DEMO)).toBe('bad')
    expect(tab.save({ type: 'clear' }).issue).toBe('cleared')
    expect(entries.has(DEMO)).toBe(false)
  })

  it('never overwrites another tab or recreates a cleared record from a stale tab', () => {
    const { client } = setup()
    const a = client()
    a.save({ type: 'enable' })
    const b = client()
    a.save({ type: 'toggle', code: 'S1' })
    const stale = b.save({ type: 'toggle', code: 'S2' })
    expect(stale.issue).toBe('changed')
    expect(stale.book.stars).toEqual(['S1'])
    a.save({ type: 'clear' })
    expect(b.save({ type: 'toggle', code: 'S3' }).issue).toBe('cleared')
    expect(client().read().raw).toBeNull()
    const c = client()
    c.save({ type: 'toggle', code: 'S4' })
    const conflict = externalUpdate(c.read(), stale.raw)
    expect(conflict.issue).toBe('conflict')
    expect(conflict.book.stars).toEqual(['S4'])
  })

  it('handles inaccessible storage or failed writes without pretending the change was saved', () => {
    const { client, area } = setup()
    const tab = client()
    const unavailable = () => {
      throw new Error('Synthetic failure')
    }
    const memory = updateFavorites(tab.read(), { type: 'toggle', code: 'S1' }, DEMO, unavailable)
    expect(memory.book.stars).toEqual(['S1'])
    expect(updateFavorites(memory, { type: 'enable' }, DEMO, unavailable).issue).toBe('write')
    const saved = tab.save({ type: 'enable' })
    area.setItem = unavailable
    expect(tab.save({ type: 'create', name: 'unsaved' })).toEqual({ ...saved, issue: 'write' })
    expect(client().read().book.groups).toEqual([])
  })
})
