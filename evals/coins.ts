import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from '../server/paths.ts'

export interface EvalCoin {
  id: string
  why: string
  license: string
  /** Two photos, or one sheet with both sides next to each other. */
  front?: string
  back?: string
  sheet?: string
  expect: { issuer: string; denomination: string; year: string; metal: string; fineness: number | null; weight: number | null }
}

export const PHOTOS = join(ROOT, 'evals/photos')
export const coins = JSON.parse(readFileSync(join(ROOT, 'evals/coins.json'), 'utf8')) as EvalCoin[]
