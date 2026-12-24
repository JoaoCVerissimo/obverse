import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Coin } from '../shared/types.ts'
import { DATA_DIR } from './paths.ts'

const db = new DatabaseSync(join(DATA_DIR, 'obverse.db'))
db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS coins (
    id         TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    body       TEXT NOT NULL
  ) STRICT;
`)

function parse(row: unknown): Coin {
  const coin = JSON.parse((row as { body: string }).body) as Coin
  // Coins saved before these were recorded.
  coin.appraisal.identity.strike ??= 'ordinary'
  coin.appraisal.identity.undated ??= false
  for (const price of coin.webPrices) price.strike ??= null
  return coin
}

// Statements are prepared from `db` on each call. Keeping only the statements would let
// Node collect the connection and close it under them.
export function saveCoin(coin: Coin): void {
  db.prepare('INSERT INTO coins (id, created_at, body) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body').run(coin.id, coin.createdAt, JSON.stringify(coin))
}
export function getCoin(id: string): Coin | null {
  const row = db.prepare('SELECT body FROM coins WHERE id = ?').get(id)
  return row ? parse(row) : null
}
export const listCoins = (): Coin[] => db.prepare('SELECT body FROM coins ORDER BY created_at DESC').all().map(parse)
export const deleteCoin = (id: string): boolean => db.prepare('DELETE FROM coins WHERE id = ?').run(id).changes > 0
