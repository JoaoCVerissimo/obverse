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

const statements = {
  put: db.prepare('INSERT INTO coins (id, created_at, body) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body'),
  get: db.prepare('SELECT body FROM coins WHERE id = ?'),
  list: db.prepare('SELECT body FROM coins ORDER BY created_at DESC'),
  remove: db.prepare('DELETE FROM coins WHERE id = ?'),
}

const parse = (row: unknown) => JSON.parse((row as { body: string }).body) as Coin

export const saveCoin = (coin: Coin): void => void statements.put.run(coin.id, coin.createdAt, JSON.stringify(coin))
export const getCoin = (id: string): Coin | null => {
  const row = statements.get.get(id)
  return row ? parse(row) : null
}
export const listCoins = (): Coin[] => statements.list.all().map(parse)
export const deleteCoin = (id: string): boolean => statements.remove.run(id).changes > 0
