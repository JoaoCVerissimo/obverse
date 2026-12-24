import { describe, expect, it } from 'vitest'
import type { Grade, PriceRecord } from '../shared/types.ts'
import { estimateAt, euroFaceValue, median, monthsBefore, quantile, readMetal, selectSales, valueCoin, type ValuationInput } from '../server/valuation.ts'

const now = new Date('2026-12-22T12:00:00Z')

const sale = (amount: number, extra: Partial<PriceRecord> = {}): PriceRecord => ({
  source: 'Test Auctions',
  title: 'Lot',
  url: 'https://example.com/lot',
  date: '2026-10-01',
  grade: 'vf',
  gradeNote: null,
  amount,
  original: { amount, currency: 'EUR' },
  kind: 'auction',
  exactIssue: true,
  strike: null,
  leftOut: null,
  ...extra,
})

const input = (extra: Partial<ValuationInput> = {}): ValuationInput => ({
  currency: 'EUR',
  months: 12,
  now,
  strike: 'ordinary',
  grade: 'vf',
  lowest: 'f',
  highest: 'xf',
  gradeConfidence: 'high',
  identityConfidence: 'high',
  issueKnown: true,
  estimates: [],
  records: [],
  melt: null,
  faceValue: null,
  searched: true,
  problems: [],
  droppedUntraced: 0,
  ...extra,
})
const melt = (value: number) => ({ metal: 'silver', pureGrams: 10, pricePerGram: value / 10, value, asOf: now.toISOString() })

describe('statistics', () => {
  it('interpolates quantiles', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5)
    expect(quantile([5], 0.75)).toBe(5)
    expect(median([9, 1, 5])).toBe(5)
  })
  it('counts months back without skipping a short one', () => {
    expect(monthsBefore(now, 12)).toBe('2025-12-22')
    expect(monthsBefore(new Date('2026-03-31T00:00:00Z'), 1)).toBe('2026-02-28')
  })
})

describe('readMetal', () => {
  it.each([
    ['Silver (.835)', 'silver', 0.835],
    ['Silver (.925) (.925 silver .075 copper)', 'silver', 0.925],
    ['Silver 0.720', 'silver', 0.72],
    ['Gold (.9167) (22 karat)', 'gold', 0.9167],
    ['Silver (900‰)', 'silver', 0.9],
  ])('reads %s', (text, metal, fineness) => expect(readMetal(text)).toEqual({ metal, fineness }))

  it.each(['Copper-nickel', 'Nickel clad copper-nickel', 'Silver plated copper', 'Copper-nickel clad copper', 'Billon (.350 silver)', 'Nordic gold', 'Silver', '', null])('gives no metal value to %s', (text) =>
    expect(readMetal(text)).toBeNull(),
  )
})

describe('euroFaceValue', () => {
  it.each([
    ['2 euro', '2016', 2],
    ['2 Euros', '2007', 2],
    ['7,50 euros', '2017', 7.5],
    ['2.5 euro', '2010', 2.5],
    ['2½ euro', '2010', 2.5],
    ['2 1/2 euro', '2010', 2.5],
    ['1/4 euro', '2006', 0.25],
    ['€10', '2004', 10],
    ['50 euro cent', '2002', 0.5],
    ['20 Euro-Cents', '2002', 0.2],
    ['5 euro', '1143-2015', 5],
  ])('reads %s of %s', (denomination, year, value) => expect(euroFaceValue(denomination, year)).toBe(value))

  it.each([
    ['200 escudos', '1993'],
    ['50 cents', '2005'],
    ['2 europa', '2002'],
    ['2 euro', '1997'],
    ['2 euro', null],
    ['euro', '2002'],
    ['', '2002'],
  ])('gives nothing for %s of %s', (denomination, year) => expect(euroFaceValue(denomination, year)).toBeNull())
})

describe('estimateAt', () => {
  const estimates = [
    { grade: 'f' as const, price: 10 },
    { grade: 'xf' as const, price: 40 },
  ]
  it('fills a gap by ratio, not by difference', () => expect(estimateAt(estimates, 'vf')).toEqual({ price: 20, exact: false }))
  it('uses the nearest grade beyond the ends', () => expect(estimateAt(estimates, 'unc')).toEqual({ price: 40, exact: false }))
  it('returns null with nothing to go on', () => expect(estimateAt([], 'vf')).toBeNull())
})

describe('selectSales', () => {
  const choose = (records: PriceRecord[], grade: Grade = 'vf') => selectSales(records, { grade, strike: 'ordinary', months: 12, now, issueKnown: true }).map((record) => record.leftOut)

  it('says why each sale was left out', () => {
    expect(
      choose([
        sale(10),
        sale(10, { kind: 'asking' }),
        sale(10, { kind: 'guide' }),
        sale(10, { exactIssue: false }),
        sale(10, { date: null }),
        sale(10, { date: '2025-12-21' }),
        sale(10, { grade: null }),
        sale(10, { grade: 'unc' }),
      ]),
    ).toEqual([null, 'Asking price, not a sale', 'Price guide, not a sale', 'Another year or mint', 'No date', 'Older than 12 months', 'No grade given', 'Very different condition'])
  })
  it('prefers the same grade when there are three or more', () => {
    expect(choose([sale(10), sale(11), sale(12), sale(30, { grade: 'xf' })])).toEqual([null, null, null, 'One grade away'])
    expect(choose([sale(10), sale(11), sale(30, { grade: 'xf' })])).toEqual([null, null, null])
  })
  it('keeps proofs and ordinary coins apart', () => {
    // Mixed together, the median would fall in between and the cheap sales would be dropped as outliers.
    const records = [4, 4.5, 5].map((amount) => sale(amount, { strike: 'ordinary' })).concat([38, 40, 42].map((amount) => sale(amount, { strike: 'proof' })))
    expect(valueCoin(input({ records })).headline).toEqual({ low: 4, mid: 4.5, high: 5 })
    expect(valueCoin(input({ records, strike: 'proof' })).headline).toEqual({ low: 38, mid: 40, high: 42 })
    expect(choose(records).slice(3)).toEqual(Array(3).fill('A proof, not an ordinary coin'))
  })
  it('drops prices far from the rest, only when there are enough to tell', () => {
    expect(choose([sale(10), sale(11), sale(12), sale(500)])).toEqual([null, null, null, 'Far from the other sales'])
    expect(choose([sale(10), sale(500)])).toEqual([null, null])
  })
})

describe('valueCoin', () => {
  it('trusts three recent sales over the catalogue', () => {
    const value = valueCoin(input({ records: [sale(10), sale(12), sale(20)], estimates: [{ grade: 'vf', price: 99 }] }))
    expect(value).toMatchObject({ basis: 'recent-sales', headline: { low: 10, mid: 12, high: 20 }, confidence: 'medium', sales: { used: 3, average: 14, median: 12 } })
  })
  it('uses the catalogue when sales are few, over the whole grade range', () => {
    const estimates = [
      { grade: 'f' as const, price: 5 },
      { grade: 'vf' as const, price: 8 },
      { grade: 'xf' as const, price: 15 },
    ]
    expect(valueCoin(input({ records: [sale(10)], estimates }))).toMatchObject({ basis: 'catalogue-estimate', headline: { low: 5, mid: 8, high: 15 } })
  })
  it('lets a recent sale without a grade widen the range, but not set the price', () => {
    const value = valueCoin(input({ records: [sale(10, { date: '2025-02-01' }), sale(12, { date: '2024-02-01' }), sale(17, { grade: null }), sale(900, { grade: null })] }))
    expect(value).toMatchObject({ basis: 'older-sales', headline: { mid: 11, high: 17 }, sales: { used: 0, average: null } })
    expect(value.reasons.join(' ')).toContain('1 recent sale that gave no grade')
  })
  it('prefers a real sale without a grade to an asking price', () => {
    const value = valueCoin(input({ records: [sale(20, { grade: null }), sale(80, { kind: 'asking' })] }))
    expect(value).toMatchObject({ basis: 'recent-sales', confidence: 'low', headline: { low: 12, mid: 20, high: 28 } })
  })
  it('never prices a worn coin above the same coin in better condition', () => {
    const records = [sale(20, { grade: null }), sale(12, { grade: 'unc', date: '2025-02-01' })]
    expect(valueCoin(input({ grade: 'f', records })).headline!.mid).toBe(12)
    expect(valueCoin(input({ grade: 'au', records })).headline!.mid).toBe(12)
  })
  it('reaches back for older sales, without mixing them into the recent average', () => {
    const value = valueCoin(input({ records: [sale(10), sale(12, { date: '2024-11-04' }), sale(14, { date: '2023' }), sale(90, { date: '2015-01-01' })] }))
    expect(value).toMatchObject({ basis: 'older-sales', confidence: 'low', headline: { mid: 12 }, sales: { used: 1, average: 10 } })
    expect(value.reasons[0]).toBe('Only 1 sale in about this grade in the last 12 months, so sales back to 2023 were used (3 in all).')
  })
  it('counts a sale dated only by year when the whole year is recent enough', () => {
    const value = valueCoin(input({ records: [sale(10, { date: '2026' }), sale(12, { date: '2025' })] }))
    expect(value.sales).toMatchObject({ used: 1, average: 10 })
  })
  it('keeps asking prices out of the average but can fall back on them, marked low', () => {
    const value = valueCoin(input({ records: [sale(30, { kind: 'asking' }), sale(50, { kind: 'asking' })] }))
    expect(value).toMatchObject({ basis: 'web-prices', confidence: 'low', headline: { mid: 40 }, sales: { used: 0, average: null } })
  })
  it('uses sales of better coins before an asking price', () => {
    const records = [sale(16, { grade: 'unc' }), sale(24, { grade: 'unc' }), sale(60, { kind: 'asking', grade: 'xf', date: null })]
    const value = valueCoin(input({ grade: 'xf', records }))
    expect(value).toMatchObject({ basis: 'other-grades', confidence: 'low', headline: { low: 10, mid: 15, high: 20 }, sales: { used: 0, average: null } })
    expect(value.reasons.join(' ')).toContain('2 sales of coins in better condition')
  })
  it('believes a cheaper offer for the same grade over a guess from better coins', () => {
    const offers = [sale(20, { kind: 'asking', date: null }), sale(22, { kind: 'asking', date: null })]
    expect(valueCoin(input({ records: [sale(100, { grade: 'unc' }), ...offers] }))).toMatchObject({ basis: 'web-prices', headline: { low: 15.75, mid: 21, high: 21 } })
    // A worse coin that brought more than this one is offered at does not push the price up either.
    expect(valueCoin(input({ records: [sale(50, { grade: 'g' }), sale(30, { kind: 'asking', date: null })] })).headline).toEqual({ low: 22.5, mid: 30, high: 30 })
  })
  it('takes off more the further away the better coin is', () => {
    const at = (grade: 'g' | 'vf') => valueCoin(input({ grade, records: [sale(1000, { grade: 'unc' })] })).headline!
    expect(at('vf').mid).toBeCloseTo(562.5)
    expect(at('g').mid).toBeCloseTo(237.3, 1)
    expect(at('g').high).toBe(1000)
  })
  it('puts a coin between the nearest worse and better ones that sold', () => {
    const records = [sale(10, { grade: 'vg' }), sale(40, { grade: 'au' }), sale(900, { grade: 'unc' })]
    expect(valueCoin(input({ records })).headline).toEqual({ low: 10, mid: 20, high: 40 })
    const contradictory = [sale(40, { grade: 'vg' }), sale(10, { grade: 'au' })]
    expect(valueCoin(input({ records: contradictory })).headline).toEqual({ low: 10, mid: 20, high: 40 })
  })
  it('gives a coin at least what worse ones brought', () => {
    expect(valueCoin(input({ grade: 'unc', records: [sale(10)] }))).toMatchObject({ basis: 'other-grades', headline: { low: 10, mid: 10, high: 15 } })
  })
  it('does not reach back further than five years, or to another year or mint', () => {
    const records = [sale(20, { grade: 'unc', date: '2015-01-01' }), sale(20, { grade: 'unc', exactIssue: false })]
    expect(valueCoin(input({ records }))).toMatchObject({ basis: 'none', headline: null })
  })
  it('keeps a price guide within what other grades sold for', () => {
    const guide = sale(90, { kind: 'guide', date: null })
    const value = valueCoin(input({ records: [guide, sale(20, { grade: 'unc' })] }))
    expect(value).toMatchObject({ basis: 'web-prices', headline: { low: 15, mid: 20, high: 20 } })
    expect(value.reasons.join(' ')).toContain('their price is the limit')
    expect(valueCoin(input({ records: [guide, sale(120, { grade: 'g' })] })).headline!.mid).toBe(120)
  })
  it('does not trust a price guide over better coins that are for sale for less', () => {
    // Real prices found for a silver 50 escudos of 1968.
    const records = [sale(40, { kind: 'guide', grade: 'xf', date: null }), ...([['vf', 39], ['au', 22.01], ['unc', 23.88], ['unc', 43.95]] as const).map(([grade, amount]) => sale(amount, { kind: 'asking', grade, date: null }))]
    const value = valueCoin(input({ grade: 'xf', records, melt: melt(14.94) }))
    expect(value).toMatchObject({ basis: 'web-prices', headline: { mid: 23.88, high: 23.88 } })
    expect(value.reasons.join(' ')).toContain('at least as good are for sale for less')
  })
  it('uses a sale with no date before a price guide, and says it may be old', () => {
    const value = valueCoin(input({ records: [sale(30, { date: null, grade: null }), sale(90, { kind: 'guide', date: null })] }))
    expect(value).toMatchObject({ basis: 'older-sales', confidence: 'low', headline: { low: 22.5, mid: 30, high: 37.5 }, sales: { used: 0 } })
    expect(value.reasons.join(' ')).toContain('1 sale with no date')
  })
  it('counts an older sale without a grade as much as one without a date', () => {
    const records = [sale(30, { grade: null, date: '2025-02-15' }), sale(32, { grade: null, date: '2025' }), sale(28, { grade: null, date: '2024-06' }), sale(900, { grade: null, date: '2015' }), sale(90, { kind: 'asking', grade: null, date: null })]
    const value = valueCoin(input({ records }))
    expect(value).toMatchObject({ basis: 'older-sales', confidence: 'low', headline: { mid: 30 }, sales: { used: 0 } })
    expect(value.reasons.join(' ')).toContain('3 older sales that gave no grade')
  })
  it('takes worse coins only as a minimum when there are asking prices', () => {
    const offers = [sale(500, { kind: 'asking', grade: 'unc', date: null }), sale(520, { kind: 'asking', grade: 'unc', date: null })]
    expect(valueCoin(input({ grade: 'unc', records: [sale(10, { grade: 'g' }), ...offers] }))).toMatchObject({ basis: 'web-prices', headline: { mid: 510 } })
  })
  it('does not let one cheap offer outweigh real sales', () => {
    const offer = sale(5, { kind: 'asking', date: null })
    expect(valueCoin(input({ records: [sale(100, { grade: null }), sale(110, { grade: null }), sale(120, { grade: null }), offer] })).headline).toMatchObject({ mid: 110, high: 154 })
    expect(valueCoin(input({ records: [sale(100, { date: null }), sale(110, { date: null }), offer] })).headline!.mid).toBe(105)
  })
  it('keeps the whole range of ungraded sales between worse and better coins', () => {
    expect(valueCoin(input({ records: [sale(100, { grade: null }), sale(30, { grade: 'unc' })] })).headline).toEqual({ low: 18, mid: 30, high: 30 })
    expect(valueCoin(input({ records: [sale(10, { grade: null }), sale(50, { grade: 'g' })] })).headline).toEqual({ low: 50, mid: 50, high: 70 })
  })
  it('lets offers limit a price guide when the year is not known either', () => {
    const records = [sale(90, { kind: 'guide', date: null, exactIssue: false }), sale(20, { kind: 'asking', grade: 'unc', date: null, exactIssue: false })]
    expect(valueCoin(input({ records, issueKnown: false })).headline!.mid).toBe(20)
  })
  it('says what is missing when older sales lack a grade or a date', () => {
    const records = [sale(30, { date: null }), sale(32, { grade: null, date: '2025-02-01' })]
    expect(valueCoin(input({ records })).reasons.join(' ')).toContain('2 sales that gave no grade or no date')
  })
  it('never presents one listed price as an exact value', () => {
    expect(valueCoin(input({ records: [sale(20, { kind: 'guide' })] })).headline).toEqual({ low: 15, mid: 20, high: 25 })
    // Nobody pays more than 20 for a coin that is on sale for 20.
    expect(valueCoin(input({ records: [sale(20, { kind: 'asking' })] })).headline).toEqual({ low: 15, mid: 20, high: 20 })
  })
  it('never prices a coin from the other version, even when the year is unknown', () => {
    const proof = { strike: 'proof' as const, exactIssue: false }
    for (const record of [sale(60, { ...proof, grade: 'unc' }), sale(40, { ...proof, kind: 'guide', grade: null, date: null }), sale(45, { ...proof, kind: 'asking', date: null })]) {
      expect(valueCoin(input({ issueKnown: false, records: [record] }))).toMatchObject({ basis: 'none', headline: null })
    }
    expect(valueCoin(input({ issueKnown: false, strike: 'proof', grade: 'unc', records: [sale(3, { strike: 'ordinary', grade: 'f' })] })).headline).toBeNull()
    // Nor does a cheap ordinary coin on offer hold down the price of a proof.
    const offered = [sale(80, { kind: 'guide', strike: 'proof', date: null }), sale(4, { kind: 'asking', strike: 'ordinary', grade: 'unc', date: null })]
    expect(valueCoin(input({ strike: 'proof', records: offered })).headline!.mid).toBe(80)
  })
  it('never values a coin below its metal', () => {
    const cheap = valueCoin(input({ records: [sale(4), sale(5), sale(6)], melt: melt(14) }))
    expect(cheap.headline).toEqual({ low: 14, mid: 14, high: 14 })
    expect(cheap.reasons.join(' ')).toContain('silver alone is worth more')
    const straddling = valueCoin(input({ records: [sale(10), sale(20), sale(30)], melt: melt(14) }))
    expect(straddling.headline).toEqual({ low: 14, mid: 20, high: 30 })
  })
  it('falls back to metal, then to nothing', () => {
    expect(valueCoin(input({ melt: melt(14) }))).toMatchObject({ basis: 'metal-only', confidence: 'low', headline: { mid: 14 } })
    expect(valueCoin(input())).toMatchObject({ basis: 'none', headline: null })
  })
  it('never values a coin that is still money below its face value', () => {
    const worn = valueCoin(input({ records: [sale(1.5), sale(1.6), sale(1.8)], faceValue: 2 }))
    expect(worn.headline).toEqual({ low: 2, mid: 2, high: 2 })
    expect(worn.reasons.join(' ')).toContain('still money')
    expect(valueCoin(input({ faceValue: 10 }))).toMatchObject({ basis: 'face-value', headline: { mid: 10 } })
  })
  it('uses the metal or the face value, whichever is more', () => {
    expect(valueCoin(input({ faceValue: 10, melt: melt(18) }))).toMatchObject({ basis: 'metal-only', headline: { mid: 18 } })
    expect(valueCoin(input({ faceValue: 10, melt: melt(7) }))).toMatchObject({ basis: 'face-value', headline: { mid: 10 } })
  })
  it('is only as sure as the weakest step', () => {
    const records = Array.from({ length: 9 }, (_, index) => sale(10 + index))
    expect(valueCoin(input({ records })).confidence).toBe('high')
    expect(valueCoin(input({ records, identityConfidence: 'low' })).confidence).toBe('low')
    expect(valueCoin(input({ records, issueKnown: false })).confidence).toBe('low')
    expect(valueCoin(input({ records, problems: ['cleaned'] }))).toMatchObject({ confidence: 'medium' })
  })
})
