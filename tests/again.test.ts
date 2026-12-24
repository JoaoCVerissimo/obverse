import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import type { Appraisal, Coin } from '../shared/types.ts'

process.env.OBVERSE_DATA = mkdtempSync(join(tmpdir(), 'obverse-test-'))
delete process.env.NUMISTA_API_KEY

const appraise = vi.fn()
vi.mock('../server/claude/appraise.ts', async (original) => ({ ...(await original<object>()), appraise: (input: unknown) => appraise(input) }))
const researchPrices = vi.fn()
vi.mock('../server/claude/webPrices.ts', async (original) => ({ ...(await original<object>()), researchPrices: (input: unknown) => researchPrices(input) }))
const { startEvaluation, startWebPrices } = await import('../server/evaluate.ts')
const { ownerText } = await import('../server/claude/appraise.ts')
const { deleteCoin, getCoin, saveCoin } = await import('../server/store.ts')

const run = { model: 'm', billing: 'plan' as const, seconds: 1, apiCostUsd: 0, turns: 1 }
const appraisal = (title: string) =>
  ({
    photos: { isCoin: true, sameCoin: true },
    identity: { title, issuer: 'Portugal', denomination: '200 escudos', year: '1993', numistaTypeId: null, numistaIssueId: null, confidence: 'high', alternatives: [] },
    specs: { metal: 'none', fineness: null, weightGrams: 21, diameterMm: 36 },
    condition: { grade: 'unc', lowest: 'unc', highest: 'unc', confidence: 'high', problems: [] },
  }) as unknown as Appraisal
const photos = { front: Buffer.from('a'), back: Buffer.from('b') }
const owner = { weightGrams: 26.5, diameterMm: null, note: 'the silver version' }
const saved: Coin = { id: 'coin', createdAt: '2026-01-01', owner: { weightGrams: null, diameterMm: null, note: null }, appraisal: appraisal('Copper-nickel'), correction: { grade: 'xf', numistaTypeId: null, numistaIssueId: null }, webPrices: [], webPricesAt: '2026-01-01', run }

const finished = async (job: ReturnType<typeof startEvaluation>) => {
  await vi.waitFor(() => expect(job.finished).toBe(true))
  return job.events.at(-1)
}
const noPrices = { output: { prices: [], dropped: 0 }, run }
/** Holds the price search open, so a test can act while it runs. */
const duringPriceSearch = async (job: ReturnType<typeof startEvaluation>, act: () => void) => {
  let finish = () => {}
  researchPrices.mockImplementation(({ signal }: { signal: AbortSignal }) => new Promise((resolve, reject) => {
    finish = () => resolve(noPrices)
    signal.addEventListener('abort', () => reject(new Error('stopped')))
  }))
  await vi.waitFor(() => expect(researchPrices).toHaveBeenCalled())
  act()
  finish()
  return finished(job)
}
beforeEach(() => {
  saveCoin(saved)
  researchPrices.mockReset().mockResolvedValue(noPrices)
})

it('replaces the saved coin, keeping its place in the collection', async () => {
  appraise.mockResolvedValue({ output: appraisal('Silver'), run })
  expect(await finished(startEvaluation(photos, owner, saved))).toEqual({ type: 'done', coinId: 'coin' })
  expect(getCoin('coin')).toMatchObject({ createdAt: '2026-01-01', owner, appraisal: { identity: { title: 'Silver' } }, correction: { grade: null } })
  expect(appraise.mock.lastCall![0]).toMatchObject({ owner, earlier: { identity: { title: 'Copper-nickel' } } })
})

it('changes nothing when the second look fails', async () => {
  appraise.mockRejectedValue(new Error('no answer'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(await finished(startEvaluation(photos, owner, saved))).toMatchObject({ type: 'error' })
  expect(getCoin('coin')).toMatchObject(saved)
})

it('changes nothing when the second look is stopped during the price search', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  appraise.mockResolvedValue({ output: appraisal('Silver'), run })
  const job = startEvaluation(photos, owner, saved)
  expect(await duringPriceSearch(job, () => job.controller.abort())).toMatchObject({ type: 'error' })
  expect(getCoin('coin')).toMatchObject(saved)
})

it('keeps the second look when its price search runs out of time, and says so', async () => {
  appraise.mockResolvedValue({ output: appraisal('Silver'), run })
  researchPrices.mockImplementation(({ signal }: { signal: AbortSignal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')))))
  const job = startEvaluation(photos, owner, saved, 50)
  expect(await finished(job)).toMatchObject({ type: 'done' })
  expect(getCoin('coin')).toMatchObject({ appraisal: { identity: { title: 'Silver' } } })
  expect(job.report!.warnings.join(' ')).toContain('longer than 8 minutes')
})

it('leads back to the coin after an error, if there is one', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  appraise.mockImplementation(({ signal }: { signal: AbortSignal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')))))
  expect(await finished(startEvaluation(photos, owner, saved, 50))).toMatchObject({ type: 'error', message: expect.stringContaining('longer than 8 minutes'), coinId: 'coin' })
  expect(await finished(startEvaluation(photos, owner, null, 50))).not.toHaveProperty('coinId')
})

it('keeps the second look when only its price search fails', async () => {
  appraise.mockResolvedValue({ output: appraisal('Silver'), run })
  researchPrices.mockRejectedValue(new Error('no answer'))
  expect(await finished(startEvaluation(photos, owner, saved))).toMatchObject({ type: 'done' })
  expect(getCoin('coin')).toMatchObject({ appraisal: { identity: { title: 'Silver' } } })
})

it('keeps a correction made to a new coin while its prices are searched', async () => {
  appraise.mockResolvedValue({ output: appraisal('New'), run })
  const job = startEvaluation(photos, owner)
  await duringPriceSearch(job, () => saveCoin({ ...getCoin(job.coinId!)!, correction: { grade: 'f', numistaTypeId: null, numistaIssueId: null } }))
  expect(getCoin(job.coinId!)).toMatchObject({ correction: { grade: 'f' } })
  expect(job.report).toMatchObject({ coin: { correction: { grade: 'f' } } })
})

it('does not bring back a new coin deleted while its prices are searched', async () => {
  appraise.mockResolvedValue({ output: appraisal('New'), run })
  const job = startEvaluation(photos, owner)
  expect(await duringPriceSearch(job, () => deleteCoin(job.coinId!))).toMatchObject({ type: 'error', message: expect.stringContaining('deleted') })
  expect(getCoin(job.coinId!)).toBeNull()
})

it('does not start a second examination of the same coin', async () => {
  appraise.mockResolvedValue({ output: appraisal('Silver'), run })
  const job = startEvaluation(photos, owner, saved)
  expect(startEvaluation(photos, owner, saved)).toBe(job)
  await finished(job)
})

it('refuses a second look while prices are searched, instead of losing what the owner typed', async () => {
  appraise.mockResolvedValue({ output: appraisal('New'), run })
  // By hand for a saved coin, and as the last step for a new one.
  const byHand = startWebPrices('coin')
  await duringPriceSearch(byHand, () => expect(() => startEvaluation(photos, owner, saved)).toThrow('Prices are being searched'))
  researchPrices.mockClear()
  const first = startEvaluation(photos, owner)
  await duringPriceSearch(first, () => expect(() => startEvaluation(photos, owner, getCoin(first.coinId!))).toThrow('Prices are being searched'))
})

it('tells the agent what was answered before and what the owner adds', () => {
  expect(ownerText({ weightGrams: null, diameterMm: null, note: null }, null)).toBe('')
  const text = ownerText(owner, saved.appraisal)
  expect(text).toContain('answered: Copper-nickel, Portugal, 1993')
  expect(text).toContain('26.5 g')
  expect(text).toContain('the silver version')
})
