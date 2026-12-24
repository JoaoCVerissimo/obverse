/**
 * Turns price records into one honest range. Pure functions, no network, no AI.
 *
 * Order of trust:
 *   1. three or more recent sales of this coin near this grade
 *   2. the catalogue's estimate for the grade
 *   3. whatever sales exist, reaching back five years, marked low confidence
 *   4. guide prices, then asking prices, marked low confidence
 *   5. the metal itself
 * A precious-metal coin is never valued below its metal.
 */
import { GRADES, type Confidence, type Currency, type Grade, type GradePrice, type PriceRecord, type Strike, type Valuation } from '../shared/types.ts'
import type { Metal } from './metals.ts'

const ENOUGH_SALES = 3
const OLDEST_USEFUL = 60

const rank = (grade: Grade) => GRADES.indexOf(grade)

export function quantile(sorted: number[], q: number): number {
  const position = (sorted.length - 1) * q
  const below = Math.floor(position)
  const low = sorted[below]!
  const high = sorted[Math.min(below + 1, sorted.length - 1)]!
  return low + (high - low) * (position - below)
}
const ascending = (values: number[]) => [...values].sort((a, b) => a - b)
export const median = (values: number[]) => quantile(ascending(values), 0.5)
export const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length

/** Reads "Silver (.835)", "Silver 0.925", "Silver (900‰)" or "Gold (.9167) (22 karat)". */
export function readMetal(text: string | null): { metal: Metal; fineness: number } | null {
  if (!text) return null
  // Plated and clad coins hold almost no precious metal, so they have no melt value here.
  if (/plated|clad|gilt|coated|washed|billon/i.test(text)) return null
  const metal = (['gold', 'silver', 'platinum', 'palladium'] as const).find((name) => new RegExp(`^\\W*${name}\\b`, 'i').test(text))
  if (!metal) return null
  const decimal = /(?:^|[^\d])[01]?\.(\d{2,4})\b/.exec(text)
  const perMille = /\b(\d{3})\s*‰/.exec(text)
  const fineness = decimal ? Number(`0.${decimal[1]}`) : perMille ? Number(perMille[1]) / 1000 : null
  return fineness && fineness > 0.05 && fineness <= 1 ? { metal, fineness } : null
}

/** Catalogue estimate at a grade. Gaps are filled on a log scale, because coin prices grow by ratio. */
export function estimateAt(estimates: GradePrice[], grade: Grade): { price: number; exact: boolean } | null {
  const known = estimates.filter((entry) => entry.price > 0).sort((a, b) => rank(a.grade) - rank(b.grade))
  if (known.length === 0) return null
  const exact = known.find((entry) => entry.grade === grade)
  if (exact) return { price: exact.price, exact: true }
  const below = known.findLast((entry) => rank(entry.grade) < rank(grade))
  const above = known.find((entry) => rank(entry.grade) > rank(grade))
  if (below && above) {
    const share = (rank(grade) - rank(below.grade)) / (rank(above.grade) - rank(below.grade))
    return { price: below.price * (above.price / below.price) ** share, exact: false }
  }
  return { price: (below ?? above)!.price, exact: false }
}

export function monthsBefore(now: Date, months: number): string {
  const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1))
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate()
  date.setUTCDate(Math.min(now.getUTCDate(), lastDay))
  return date.toISOString().slice(0, 10)
}

const NO_GRADE = 'No grade given'

/** Marks each record as used, or says why it was left out. */
export function selectSales(records: PriceRecord[], options: { grade: Grade; strike: Strike; months: number; now: Date; issueKnown: boolean }): PriceRecord[] {
  const since = monthsBefore(options.now, options.months)
  const firstPass = records.map((record): PriceRecord => ({ ...record, leftOut: reasonToLeaveOut(record) }))

  function reasonToLeaveOut(record: PriceRecord): string | null {
    if (record.kind === 'asking') return 'Asking price, not a sale'
    if (record.kind === 'guide') return 'Price guide, not a sale'
    if (record.strike && record.strike !== options.strike) return record.strike === 'proof' ? 'A proof, not an ordinary coin' : 'An ordinary coin, not a proof'
    if (options.issueKnown && !record.exactIssue) return 'Another year or mint'
    if (!record.date) return 'No date'
    // Dates are compared as text, so "2025" counts as its first day. That errs towards leaving a sale out.
    if (record.date < since) return `Older than ${options.months} months`
    if (!record.grade) return NO_GRADE
    if (Math.abs(rank(record.grade) - rank(options.grade)) > 1) return 'Very different condition'
    return null
  }

  // Prefer sales at exactly this grade when there are enough of them.
  const near = firstPass.filter((record) => !record.leftOut)
  const same = near.filter((record) => record.grade === options.grade)
  const secondPass = same.length >= ENOUGH_SALES ? firstPass.map((record) => (record.leftOut || record.grade === options.grade ? record : { ...record, leftOut: 'One grade away' })) : firstPass

  // Mixed lots, mislabelled varieties and typing errors show up as prices far from the rest.
  const amounts = secondPass.filter((record) => !record.leftOut).map((record) => record.amount)
  if (amounts.length < 4) return secondPass
  const middle = median(amounts)
  return secondPass.map((record) => (!record.leftOut && (record.amount > middle * 4 || record.amount < middle / 4) ? { ...record, leftOut: 'Far from the other sales' } : record))
}

export interface ValuationInput {
  currency: Currency
  months: number
  now: Date
  strike: Strike
  grade: Grade
  lowest: Grade
  highest: Grade
  gradeConfidence: Confidence
  identityConfidence: Confidence
  issueKnown: boolean
  estimates: GradePrice[]
  records: PriceRecord[]
  melt: Valuation['melt']
  /** Damage beyond normal wear, in words. */
  problems: string[]
  droppedUntraced: number
}

const CONFIDENCE: Confidence[] = ['low', 'medium', 'high']
const weakest = (...levels: Confidence[]) => CONFIDENCE[Math.min(...levels.map((level) => CONFIDENCE.indexOf(level)))]!

const many = (count: number, one: string, more = `${one}s`) => `${count} ${count === 1 ? one : more}`

export function valueCoin(input: ValuationInput): Valuation {
  const records = selectSales(input.records, input).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
  const used = ascending(records.filter((record) => !record.leftOut).map((record) => record.amount))
  const reasons: string[] = []

  let headline: Valuation['headline'] = null
  let basis: Valuation['basis'] = 'none'
  let confidence: Confidence = 'low'

  const atGrade = estimateAt(input.estimates, input.grade)
  // The same rules over a longer period. Used only when the recent sales and the catalogue are not enough.
  const reaching = selectSales(input.records, { ...input, months: Math.max(OLDEST_USEFUL, input.months) }).filter((record) => !record.leftOut)

  // Real and recent, but in unknown condition: too vague for the average, too useful to ignore when little else is known.
  const ungraded = ascending(records.filter((record) => record.leftOut === NO_GRADE).map((record) => record.amount))
  const recently = used.length === 0 ? `No sales in about this grade in the last ${many(input.months, 'month')}` : `Only ${many(used.length, 'sale')} in about this grade in the last ${many(input.months, 'month')}`

  if (used.length >= ENOUGH_SALES) {
    basis = 'recent-sales'
    headline = used.length >= 5 ? { low: quantile(used, 0.25), mid: median(used), high: quantile(used, 0.75) } : { low: used[0]!, mid: median(used), high: used.at(-1)! }
    confidence = used.length >= 8 ? 'high' : 'medium'
    reasons.push(`Based on ${many(used.length, 'sale')} in the last ${many(input.months, 'month')}.`)
  } else if (atGrade) {
    basis = 'catalogue-estimate'
    const ends = [estimateAt(input.estimates, input.lowest)!.price, atGrade.price, estimateAt(input.estimates, input.highest)!.price]
    headline = { low: Math.min(...ends), mid: atGrade.price, high: Math.max(...ends) }
    confidence = atGrade.exact ? 'medium' : 'low'
    reasons.push(`${recently}, so this is the catalogue’s estimate.`)
    if (!atGrade.exact) reasons.push('The catalogue has no price for this exact grade. It was worked out from the grades beside it.')
  } else if (reaching.length > 0) {
    const amounts = ascending(reaching.map((record) => record.amount))
    const mid = median(amounts)
    const older = reaching.length > used.length
    basis = older ? 'older-sales' : 'recent-sales'
    const alsoSold = ungraded.filter((amount) => amount < mid * 4 && amount > mid / 4)
    headline = { low: Math.min(...amounts, ...alsoSold, mid * 0.75), mid, high: Math.max(...amounts, ...alsoSold, mid * 1.25) }
    const oldest = reaching.map((record) => record.date!).sort()[0]!.slice(0, 4)
    reasons.push(older ? `${recently}, so sales back to ${oldest} were used (${reaching.length} in all).` : `${recently}, so the range is wide.`)
    if (alsoSold.length > 0) reasons.push(`The range also covers ${many(alsoSold.length, 'recent sale')} that gave no grade.`)
  } else if (ungraded.length > 0) {
    // Such a coin may have been in better condition than this one, so sales of better coins set a ceiling.
    const since = monthsBefore(input.now, OLDEST_USEFUL)
    const better = input.records.filter((record) => record.kind !== 'asking' && record.kind !== 'guide' && record.grade && rank(record.grade) > rank(input.grade) && (record.exactIssue || !input.issueKnown) && (record.date ?? '') >= since)
    const ceiling = better.length > 0 ? median(better.map((record) => record.amount)) : Infinity
    const mid = Math.min(median(ungraded), ceiling)
    basis = 'recent-sales'
    headline = { low: Math.min(ungraded[0]!, mid * 0.6), mid, high: Math.max(ungraded.at(-1)!, mid * 1.4) }
    reasons.push(`${recently}. Based on ${many(ungraded.length, 'recent sale')} that gave no grade, so the range is wide.`)
    if (mid === ceiling) reasons.push('Coins in better condition sold for less than that, so their price is the limit.')
  } else {
    const guesses = records.filter((record) => (record.kind === 'guide' || record.kind === 'asking') && (record.exactIssue || !input.issueKnown) && (!record.grade || Math.abs(rank(record.grade) - rank(input.grade)) <= 1))
    const guides = guesses.filter((record) => record.kind === 'guide')
    const chosen = ascending((guides.length > 0 ? guides : guesses).map((record) => record.amount))
    if (chosen.length > 0) {
      basis = 'web-prices'
      headline = { low: chosen[0]!, mid: median(chosen), high: chosen.at(-1)! }
      reasons.push(guides.length > 0 ? `No recent sales. Based on ${many(guides.length, 'price guide entry', 'price guide entries')}.` : `No recent sales. Based on ${many(chosen.length, 'asking price')}, and coins often sell for less than asked.`)
    }
  }

  if (input.melt) {
    if (!headline) {
      basis = 'metal-only'
      headline = { low: input.melt.value, mid: input.melt.value, high: input.melt.value }
      reasons.push('No collector prices were found. This is only what the metal is worth.')
    } else if (headline.mid < input.melt.value) {
      const floor = input.melt.value
      headline = { low: Math.max(headline.low, floor), mid: floor, high: Math.max(headline.high, floor) }
      reasons.push(`The ${input.melt.metal} alone is worth more than collectors were paying, so the metal sets the value.`)
    } else if (headline.low < input.melt.value) {
      headline = { ...headline, low: input.melt.value }
    }
  }

  if (headline) {
    if (!input.issueKnown && basis !== 'metal-only') reasons.push('The exact year and mint were not matched, and those can change the price a lot.')
    if (input.identityConfidence !== 'high') reasons.push('The coin itself was not identified with full confidence.')
    if (input.gradeConfidence === 'low') reasons.push('The photos leave the condition open.')
    if (input.problems.length > 0) reasons.push(`Damaged coins usually sell below this range (${input.problems.join(', ')}).`)
    confidence = weakest(confidence, input.identityConfidence, input.gradeConfidence === 'low' ? 'low' : 'high', input.issueKnown ? 'high' : 'low', input.problems.length > 0 ? 'medium' : 'high')
  } else {
    reasons.push('No source had a usable price for this coin.')
  }

  return {
    currency: input.currency,
    computedAt: input.now.toISOString(),
    headline,
    basis,
    confidence,
    reasons,
    sales: { months: input.months, used: used.length, average: used.length ? mean(used) : null, median: used.length ? median(used) : null, records },
    estimates: [...input.estimates].sort((a, b) => rank(a.grade) - rank(b.grade)),
    melt: input.melt,
    droppedUntraced: input.droppedUntraced,
  }
}
