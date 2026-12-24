import { expect, it, vi } from 'vitest'
import type { Coin, WebPrice } from '../shared/types.ts'
import { buildReport } from '../server/report.ts'
import { getSettings } from '../server/settings.ts'

// Euros, no precious metal and no catalogue, so nothing here needs the network.
const settings = { ...getSettings(), currency: 'EUR' as const, numistaKey: null }

const coin = (identity: object, extra: { concern?: string; webPrices?: WebPrice[] } = {}) =>
  ({
    id: 'x',
    owner: { weightGrams: null, diameterMm: null, note: null },
    correction: { grade: null, numistaTypeId: null, numistaIssueId: null },
    webPrices: extra.webPrices ?? [],
    webPricesAt: '2026-01-01',
    appraisal: {
      identity: { title: '2 Euro', issuer: 'Portugal', denomination: '2 euro', year: '2016', undated: false, numistaTypeId: null, numistaIssueId: null, confidence: 'high', ...identity },
      specs: { metal: 'none', fineness: null, weightGrams: 8.5, diameterMm: 25.75 },
      condition: { grade: 'vf', lowest: 'vf', highest: 'vf', confidence: 'high', problems: [] },
      authenticityConcern: extra.concern ?? null,
    },
  }) as unknown as Coin

it('gives a euro coin without prices its face value, unless it may be a copy', async () => {
  expect((await buildReport(coin({}), settings)).valuation).toMatchObject({ basis: 'face-value', headline: { mid: 2 } })
  expect((await buildReport(coin({}, { concern: 'Wrong lettering' }), settings)).valuation).toMatchObject({ basis: 'none', headline: null })
})

it('does not say that nothing was found when the search never finished', async () => {
  const reasons = async (webPricesAt: string | null) => (await buildReport({ ...coin({}), webPricesAt }, settings)).valuation.reasons.join(' ')
  expect(await reasons('2026-01-01')).toContain('No collector prices were found.')
  expect(await reasons(null)).toContain('The search for collector prices has not finished.')
  expect(await reasons(null)).not.toContain('were found')
})

it('does not hold a missing date against a type that never had one', async () => {
  const webPrices = [20, 22, 24].map((amount) => ({ source: 's', title: 'Ceitil', url: 'https://example.com', date: new Date().toISOString().slice(0, 10), grade: 'vf', amount, currency: 'EUR', kind: 'auction', exactIssue: true }) as WebPrice)
  const medieval = { title: 'Ceitil', denomination: '1 ceitil', year: null }
  expect((await buildReport(coin({ ...medieval, undated: true }, { webPrices }), settings)).valuation.confidence).toBe('medium')
  const unread = (await buildReport(coin({ ...medieval, undated: false }, { webPrices }), settings)).valuation
  expect(unread.confidence).toBe('low')
  expect(unread.reasons.join(' ')).toContain('exact year and mint were not matched')
})

it('says so when prices cannot be converted', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })))
  const price = (amount: number, currency: string) => ({ source: 's', title: 't', url: 'https://example.com', date: new Date().toISOString().slice(0, 10), grade: 'vf', amount, currency, kind: 'sold', exactIssue: true, strike: null }) as WebPrice
  const report = await buildReport(coin({}, { webPrices: [price(20, 'EUR'), price(25, 'USD'), price(30, 'GBP')] }), settings)
  vi.unstubAllGlobals()
  expect(report.valuation.headline).toMatchObject({ mid: 20 })
  expect(report.warnings).toEqual(['2 prices in other currencies are left out, because no exchange rate was found.'])
})
