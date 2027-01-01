import type { News } from './types'
import { sourceKey } from './news-rules'

// Keep two full response windows in memory across polling, retries and manual refreshes.
const MAX_RECEIPTS = 400
const BEIJING_OFFSET = 8 * 3600000

export function receiveNews(rows: News[], receipts: Map<string, string>, now: number): News[] {
  const stamp = new Date(now + BEIJING_OFFSET).toISOString().slice(0, 19).replace('T', ' ')
  return rows.map((row) => {
    const key = sourceKey(row)
    const receivedAt = receipts.get(key) ?? stamp
    receipts.delete(key)
    receipts.set(key, receivedAt)
    if (receipts.size > MAX_RECEIPTS) receipts.delete(receipts.keys().next().value!)
    return { ...row, receivedAt }
  })
}
