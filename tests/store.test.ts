import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { expect, it } from 'vitest'
import type { Coin } from '../shared/types.ts'

process.env.OBVERSE_DATA = mkdtempSync(join(tmpdir(), 'obverse-test-'))
const { deleteCoin, getCoin, listCoins, saveCoin } = await import('../server/store.ts')

const coin = (id: string, createdAt: string) => ({ id, createdAt, webPrices: [], appraisal: { identity: {} } }) as unknown as Coin

it('keeps working after memory is cleaned up', async () => {
  // Node closes a SQLite connection once nothing refers to it, even if its statements are still in use.
  setFlagsFromString('--expose-gc')
  const collect = runInNewContext('gc') as () => void
  for (let round = 0; round < 5; round += 1) {
    collect()
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  expect(listCoins()).toEqual([])
})

it('saves, updates, lists newest first and deletes', () => {
  saveCoin(coin('old', '2026-01-01'))
  saveCoin(coin('new', '2026-02-01'))
  saveCoin({ ...coin('old', '2026-01-01'), webPricesAt: '2026-03-01' })
  expect(listCoins().map((saved) => saved.id)).toEqual(['new', 'old'])
  expect(getCoin('old')?.webPricesAt).toBe('2026-03-01')
  expect(deleteCoin('old')).toBe(true)
  expect(deleteCoin('old')).toBe(false)
  expect(getCoin('old')).toBeNull()
})

it('opens coins saved before strikes were recorded', () => {
  saveCoin({ ...coin('early', '2026-01-01'), webPrices: [{ amount: 5 }] } as unknown as Coin)
  expect(getCoin('early')).toMatchObject({ appraisal: { identity: { strike: 'ordinary' } }, webPrices: [{ amount: 5, strike: null }] })
  deleteCoin('early')
})
