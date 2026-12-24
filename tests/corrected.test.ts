import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Coin, WebPrice } from '../shared/types.ts'
import { buildReport, correctedAppraisal } from '../server/report.ts'
import { getSettings } from '../server/settings.ts'

const settings = { ...getSettings(), currency: 'EUR' as const, numistaKey: 'key-for-tests' }
const NICKEL = 1
const SILVER = 2

// The same commemorative in two versions, the way the catalogue lists them.
const catalogue: Record<string, unknown> = {
  '/types/1': { id: NICKEL, title: '200 Escudos (Tanegashima)', issuer: { name: 'Portugal' }, composition: { text: 'Copper-nickel' } },
  '/types/1/issues': [{ id: 10, year: 1993 }, { id: 11, year: 1994 }],
  '/types/2': { id: SILVER, title: '200 Escudos (Tanegashima; Silver)', issuer: { name: 'Portugal' }, composition: { text: 'Copper-nickel' } },
  '/types/2/issues': [{ id: 20, year: 1993 }, { id: 21, year: 1993, comment: 'Proof' }],
}
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const path = new URL(url).pathname.replace('/v3', '')
    if (path.endsWith('/sales_records')) return Response.json({ sales_count: 0, sales_records: [] })
    if (path.endsWith('/prices')) return Response.json({ currency: 'EUR', prices: [] })
    return path in catalogue ? Response.json(catalogue[path]) : new Response('{}', { status: 404 })
  }))
})
afterEach(() => vi.unstubAllGlobals())

const price = (amount: number, strike: WebPrice['strike']) => ({ source: 's', title: 't', url: 'https://example.com', date: new Date().toISOString().slice(0, 10), grade: 'unc', amount, currency: 'EUR', kind: 'sold', exactIssue: true, strike }) as WebPrice
/** The agent called it a silver proof. */
const coin = (correction: Partial<Coin['correction']> = {}, extra: Partial<Coin> = {}) =>
  ({
    id: 'x',
    owner: { weightGrams: null, diameterMm: null, note: null },
    correction: { grade: null, numistaTypeId: null, numistaIssueId: null, ...correction },
    webPrices: [price(38, 'proof'), price(40, 'proof'), price(42, 'proof'), price(4, 'ordinary')],
    webPricesAt: '2026-01-01',
    appraisal: {
      identity: { title: 'Tanegashima', issuer: 'Portugal', denomination: '200 escudos', year: '1993', mintMark: null, strike: 'proof', numistaTypeId: SILVER, numistaIssueId: 21, confidence: 'high', alternatives: [] },
      specs: { composition: 'Silver', metal: 'none', fineness: null, weightGrams: 21, diameterMm: 36 },
      condition: { grade: 'unc', lowest: 'unc', highest: 'unc', confidence: 'high', problems: [] },
    },
    ...extra,
  }) as unknown as Coin

it('keeps the prices of the coin they were searched for', async () => {
  const report = await buildReport(coin(), settings)
  expect(report).toMatchObject({ strike: 'proof', warnings: [], valuation: { headline: { mid: 40 } } })
})

it('drops them when the owner chooses another version, and says why', async () => {
  const report = await buildReport(coin({ numistaTypeId: NICKEL }), settings)
  expect(report).toMatchObject({ strike: 'ordinary', valuation: { basis: 'none', headline: null } })
  expect(report.warnings.join(' ')).toContain('Search the web again')
})

it('drops them when the owner chooses another year', async () => {
  const ordinary = { ...coin().appraisal, identity: { ...coin().appraisal.identity, strike: 'ordinary' as const, numistaTypeId: NICKEL, numistaIssueId: 10 } }
  expect((await buildReport(coin({}, { appraisal: ordinary }), settings)).valuation.headline).toMatchObject({ mid: 4 })
  expect((await buildReport(coin({ numistaIssueId: 11 }, { appraisal: ordinary }), settings)).valuation.headline).toBeNull()
  // The agent read 1993 but did not say which issue. Choosing 1993 confirms what was searched for.
  const open = { ...ordinary, identity: { ...ordinary.identity, numistaIssueId: null } }
  expect((await buildReport(coin({ numistaIssueId: 10 }, { appraisal: open }), settings)).valuation.headline).toMatchObject({ mid: 4 })
})

it('uses prices searched for after the correction', async () => {
  const searched = { webPricesFor: { typeId: NICKEL, issueId: null } }
  expect((await buildReport(coin({ numistaTypeId: NICKEL }, searched), settings)).valuation.headline).toMatchObject({ mid: 4 })
  // Going back to the agent's coin makes them the wrong ones.
  expect((await buildReport(coin({}, searched), settings)).valuation.headline).toBeNull()
})

it('searches for the coin and grade the owner chose', async () => {
  expect(await correctedAppraisal(coin({ grade: 'vf' }), settings)).toMatchObject({ identity: { title: 'Tanegashima', strike: 'proof' }, condition: { grade: 'vf' } })
  expect(await correctedAppraisal(coin({ numistaTypeId: NICKEL }), settings)).toMatchObject({
    identity: { title: '200 Escudos (Tanegashima)', year: '1993', strike: 'ordinary' },
    specs: { composition: 'Copper-nickel' },
  })
  expect(await correctedAppraisal(coin({ numistaIssueId: 20 }), settings)).toMatchObject({ identity: { year: '1993', strike: 'ordinary' } })
})
