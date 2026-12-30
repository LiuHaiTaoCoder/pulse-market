import { useEffect, useState } from 'react'
import { z } from 'zod'

const MAX_GROUPS = 30
const MAX_STARS = 500
export const MAX_NAME = 24
const CODE = z.string().min(1).max(160)
const CODES = z
  .array(CODE)
  .max(MAX_STARS)
  .refine((codes) => new Set(codes).size === codes.length)
const GROUP = z.strictObject({
  id: z.int().positive(),
  name: z
    .string()
    .min(1)
    .max(MAX_NAME)
    .refine((name) => name === name.trim()),
  codes: CODES,
})
const BOOK = z
  .strictObject({
    version: z.literal(1),
    stars: CODES,
    nextId: z.int().positive(),
    groups: z.array(GROUP).max(MAX_GROUPS),
  })
  .refine(({ stars, nextId, groups }) => {
    const codes = new Set(stars)
    return (
      new Set(groups.map((g) => g.id)).size === groups.length &&
      new Set(groups.map((g) => g.name.toLowerCase())).size === groups.length &&
      groups.every((g) => g.id < nextId && g.codes.every((code) => codes.has(code)))
    )
  })

type Book = z.infer<typeof BOOK>
type Action =
  | { type: 'toggle'; code: string }
  | { type: 'create'; name: string }
  | { type: 'rename'; id: number; name: string }
  | { type: 'delete'; id: number }
  | { type: 'member'; id: number; code: string }
  | { type: 'enable' | 'disable' | 'clear' }
type Issue =
  'corrupt' | 'storage' | 'write' | 'changed' | 'cleared' | 'invalid' | 'duplicate' | 'limit' | 'conflict'
interface State {
  book: Book
  raw: string | null
  issue: Issue | null
}
type StorageArea = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
function empty(): Book {
  return { version: 1, nextId: 1, stars: [], groups: [] }
}
export function favoritesKey(demo: boolean): string {
  return 'pulse.favorites.v1.' + (demo ? 'demo' : 'live')
}

export function readFavorites(raw: string | null): State {
  if (raw === null) return { book: empty(), raw, issue: null }
  try {
    const result = BOOK.safeParse(JSON.parse(raw) as unknown)
    if (result.success) return { book: result.data, raw, issue: null }
  } catch {
    // Preserve the original bytes until the user explicitly clears the record.
  }
  return { book: empty(), raw, issue: 'corrupt' }
}

function toggleCode(codes: string[], code: string): string[] {
  return codes.includes(code) ? codes.filter((c) => c !== code) : [...codes, code]
}

function edit(book: Book, action: Action): Book | Issue {
  const { groups, stars, nextId } = book
  if ('id' in action && !groups.some((g) => g.id === action.id)) return 'changed'
  switch (action.type) {
    case 'toggle':
      if (!CODE.safeParse(action.code).success) return 'invalid'
      if (!stars.includes(action.code) && stars.length >= MAX_STARS) return 'limit'
      return {
        ...book,
        stars: toggleCode(stars, action.code),
        groups: groups.map((g) => ({ ...g, codes: g.codes.filter((code) => code !== action.code) })),
      }
    case 'create':
    case 'rename': {
      const name = action.name.trim()
      if (!name || name.length > MAX_NAME) return 'invalid'
      if (
        groups.some(
          (g) =>
            (action.type === 'create' || g.id !== action.id) && g.name.toLowerCase() === name.toLowerCase(),
        )
      )
        return 'duplicate'
      if (action.type === 'rename')
        return { ...book, groups: groups.map((g) => (g.id === action.id ? { ...g, name } : g)) }
      if (groups.length >= MAX_GROUPS || !Number.isSafeInteger(nextId + 1)) return 'limit'
      return { ...book, nextId: nextId + 1, groups: [...groups, { id: nextId, name, codes: [] }] }
    }
    case 'member':
      if (!stars.includes(action.code)) return 'changed'
      return {
        ...book,
        groups: groups.map((g) =>
          g.id === action.id ? { ...g, codes: toggleCode(g.codes, action.code) } : g,
        ),
      }
    case 'delete':
      return { ...book, groups: groups.filter((g) => g.id !== action.id) }
    case 'clear':
      return empty()
    default:
      return book
  }
}

export function updateFavorites(state: State, action: Action, key: string, area: () => StorageArea): State {
  if (state.issue === 'corrupt' && action.type !== 'clear') return state
  const book = edit(state.book, action)
  if (typeof book === 'string') return { ...state, issue: book }
  // Session-only changes must never write, even if another tab enabled persistence.
  if (state.raw === null && action.type !== 'enable') {
    return {
      book,
      raw: null,
      issue: state.issue === 'storage' || state.issue === 'conflict' ? state.issue : null,
    }
  }
  try {
    const storage = area()
    const actual = storage.getItem(key)
    if (actual !== state.raw) return externalUpdate(state, actual)
    const raw = action.type === 'disable' || action.type === 'clear' ? null : JSON.stringify(book)
    if (raw === null) storage.removeItem(key)
    else storage.setItem(key, raw)
    return { book, raw, issue: action.type === 'clear' ? 'cleared' : null }
  } catch {
    return { ...state, issue: state.issue === 'corrupt' ? 'corrupt' : 'write' }
  }
}

export function externalUpdate(current: State, raw: string | null): State {
  if (current.raw === raw) return current
  if (current.raw === null && (current.book.stars.length || current.book.groups.length))
    return { ...current, issue: 'conflict' }
  const next = readFavorites(raw)
  return { ...next, issue: next.issue ?? (raw === null ? 'cleared' : 'changed') }
}

function load(key: string): State {
  try {
    return readFavorites(localStorage.getItem(key))
  } catch {
    return { book: empty(), raw: null, issue: 'storage' }
  }
}

export interface FavoriteCollection extends Book {
  saved: boolean
  issue: Issue | null
  toggle: (code: string) => void
  change: (action: Action) => Promise<boolean>
}

// Desk is keyed by feed mode so a mode change mounts a new collection.
export function useFavorites(demo: boolean): FavoriteCollection {
  const key = favoritesKey(demo)
  const [state, set] = useState(() => load(key))
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== null && event.key !== key) return
      const latest = load(key)
      if (latest.issue === 'storage') return
      set((current) => externalUpdate(current, latest.raw))
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key])
  async function change(action: Action): Promise<boolean> {
    const write = () => {
      const next = updateFavorites(state, action, key, () => localStorage)
      set(next)
      return (
        next.issue === null ||
        (next.issue === 'cleared' && action.type === 'clear') ||
        (next.book !== state.book && next.raw === null && state.raw === null)
      )
    }
    if ((state.raw !== null || action.type === 'enable') && navigator.locks) {
      try {
        return await navigator.locks.request(key, write)
      } catch {
        set((current) => ({ ...current, issue: current.issue === 'corrupt' ? 'corrupt' : 'write' }))
        return false
      }
    }
    return write()
  }
  return {
    ...state.book,
    issue: state.issue,
    saved: state.raw !== null && state.issue !== 'corrupt',
    toggle: (code) => void change({ type: 'toggle', code }),
    change,
  }
}
