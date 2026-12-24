import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import type { Appraisal, Coin } from '../shared/types.ts'

process.env.OBVERSE_DATA = mkdtempSync(join(tmpdir(), 'obverse-test-'))
delete process.env.NUMISTA_API_KEY

const appraise = vi.fn()
vi.mock('../server/claude/appraise.ts', async (original) => ({ ...(await original<object>()), appraise: (input: unknown) => appraise(input) }))
vi.mock('../server/claude/webPrices.ts', async (original) => ({ ...(await original<object>()), researchPrices: async () => ({ output: { prices: [], dropped: 0 }, run }) }))
const { startEvaluation } = await import('../server/evaluate.ts')
const { ownerText } = await import('../server/claude/appraise.ts')
const { getCoin, saveCoin } = await import('../server/store.ts')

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
beforeEach(() => saveCoin(saved))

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

it('does not start a second examination of the same coin', async () => {
  appraise.mockResolvedValue({ output: appraisal('Silver'), run })
  const job = startEvaluation(photos, owner, saved)
  expect(startEvaluation(photos, owner, saved)).toBe(job)
  await finished(job)
})

it('tells the agent what was answered before and what the owner adds', () => {
  expect(ownerText({ weightGrams: null, diameterMm: null, note: null }, null)).toBe('')
  const text = ownerText(owner, saved.appraisal)
  expect(text).toContain('answered: Copper-nickel, Portugal, 1993')
  expect(text).toContain('26.5 g')
  expect(text).toContain('the silver version')
})
