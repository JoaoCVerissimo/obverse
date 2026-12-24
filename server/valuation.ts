/**
 * Turns price records into one honest range. Pure functions, no network, no AI.
 *
 * Order of trust:
 *   1. three or more recent sales of this coin near this grade
 *   2. the catalogue's estimate for the grade
 *   3. whatever sales exist, reaching back five years, marked low confidence
 *   4. sales with no date, or older ones with no grade, then guide prices
 *   5. sales in clearly better or worse condition, unless coins as good as this one are for sale for less,
 *      or only worse coins sold and there are asking prices
 *   6. asking prices
 *      (4 to 6, and sales with no grade, never exceed what better coins sold for.
 *      Guides and asking prices never exceed what coins as good as this one are for sale for either.)
 *   7. the metal itself, or the face value of a coin that is still money
 * A coin is never valued below its metal or its face value.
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

/**
 * What a euro coin can still be spent for, read from its denomination: "2 euro", "2,50 Euros", "2½ euro", "50 euro cent".
 * Only euros, because for other money it takes a catalogue to know whether a coin is still valid.
 */
export function euroFaceValue(denomination: string, year: string | null): number | null {
  // Euro coins carry dates from 1999 on. Earlier "euros" are tokens and trial pieces.
  if (!year || !(Number(/\d{4}$/.exec(year.trim())?.[0]) >= 1999)) return null
  const plain = denomination.trim().replace(/^€\s*(.+)$/, '$1 euro').replace('½', ' 1/2').replace('¼', ' 1/4').replace(',', '.')
  const match = /^(\d+(?:\.\d+)?)?\s*(?:1\/([24]))?\s*(?:euros?|€)(?:[\s-]*(cents?))?(?![a-z])/i.exec(plain)
  if (!match) return null
  const amount = Number(match[1] ?? 0) + (match[2] ? 1 / Number(match[2]) : 0)
  return amount > 0 ? amount / (match[3] ? 100 : 1) : null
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
const NO_DATE = 'No date'
const OLDER = 'Older than'

/** Marks each record as used, or says why it was left out. */
export function selectSales(records: PriceRecord[], options: { grade: Grade; strike: Strike; months: number; now: Date; issueKnown: boolean }): PriceRecord[] {
  const since = monthsBefore(options.now, options.months)
  const firstPass = records.map((record): PriceRecord => ({ ...record, leftOut: reasonToLeaveOut(record) }))

  function reasonToLeaveOut(record: PriceRecord): string | null {
    if (record.kind === 'asking') return 'Asking price, not a sale'
    if (record.kind === 'guide') return 'Price guide, not a sale'
    if (record.strike && record.strike !== options.strike) return record.strike === 'proof' ? 'A proof, not an ordinary coin' : 'An ordinary coin, not a proof'
    if (options.issueKnown && !record.exactIssue) return 'Another year or mint'
    if (!record.date) return NO_DATE
    // Dates are compared as text, so "2025" counts as its first day. That errs towards leaving a sale out.
    if (record.date < since) return `${OLDER} ${options.months} months`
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
  faceValue: number | null
  /** False while no search for collector prices has finished. That is not the same as finding nothing. */
  searched: boolean
  /** Damage beyond normal wear, in words. */
  problems: string[]
  droppedUntraced: number
}

/**
 * What this coin sold for in the nearest clearly better and clearly worse condition.
 * These sales cannot enter an average, but a coin should not cost more than a better one, or less than a worse one.
 */
function otherGrades(input: ValuationInput): { better: number | null; worse: number | null; count: number; between: number | null; gradesToBetter: number } {
  const since = monthsBefore(input.now, OLDEST_USEFUL)
  const sold = input.records.filter((record) => record.kind !== 'asking' && record.kind !== 'guide' && record.grade && Math.abs(rank(record.grade) - rank(input.grade)) > 1 && (record.exactIssue || !input.issueKnown) && (record.date ?? '') >= since)
  const byGrade = GRADES.flatMap((grade): GradePrice[] => {
    const amounts = sold.filter((record) => record.grade === grade).map((record) => record.amount)
    return amounts.length > 0 ? [{ grade, price: median(amounts) }] : []
  })
  const worse = byGrade.findLast((entry) => rank(entry.grade) < rank(input.grade))?.price ?? null
  const above = byGrade.find((entry) => rank(entry.grade) > rank(input.grade))
  const better = above?.price ?? null
  const gradesToBetter = above ? rank(above.grade) - rank(input.grade) : 0
  if (worse === null || better === null) return { worse, better, count: sold.length, between: null, gradesToBetter }
  // With few sales the worse coin can happen to have brought more. The two still mark the range.
  return { worse: Math.min(worse, better), better: Math.max(worse, better), count: sold.length, between: estimateAt(byGrade, input.grade)!.price, gradesToBetter }
}

/** What those sales suggest for this coin. */
function guessFrom({ better, worse, count, between, gradesToBetter }: ReturnType<typeof otherGrades>): { low: number; mid: number; high: number; reason: string } | null {
  if (between !== null) return { low: worse!, mid: between, high: better!, reason: `The price lies between what worse and better coins sold for (${many(count, 'sale')}).` }
  if (better !== null) {
    // Each grade down takes off about a quarter. The further away the better coin is, the wider the range.
    const mid = better * 0.75 ** (gradesToBetter - 1)
    return { low: (mid * 2) / 3, mid, high: better, reason: `Based on ${many(count, 'sale')} of coins in better condition. This one should bring less, but how much less is a guess.` }
  }
  if (worse !== null) return { low: worse, mid: worse, high: worse * 1.5, reason: `Based on ${many(count, 'sale')} of coins in worse condition. This one should bring at least that.` }
  return null
}

const CONFIDENCE: Confidence[] = ['low', 'medium', 'high']
const weakest = (...levels: Confidence[]) => CONFIDENCE[Math.min(...levels.map((level) => CONFIDENCE.indexOf(level)))]!

const many = (count: number, one: string, more = `${one}s`) => `${count} ${count === 1 ? one : more}`

export function valueCoin(input: ValuationInput): Valuation {
  const records = selectSales(input.records, input).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
  // Proofs and ordinary coins are listed together, but one never says anything about the price of the other.
  const comparable = records.filter((record) => !record.strike || record.strike === input.strike)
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
  const others = otherGrades({ ...input, records: comparable })

  // Everything below is weak evidence, so it is held against what else is known about the coin.
  const near = comparable.filter((record) => (record.exactIssue || !input.issueKnown) && (!record.grade || Math.abs(rank(record.grade) - rank(input.grade)) <= 1))
  const amountsOf = (list: PriceRecord[]) => ascending(list.map((record) => record.amount))
  const oldest = monthsBefore(input.now, OLDEST_USEFUL)
  const undated = near.filter((record) => record.leftOut === NO_DATE)
  // Knowing the date of a sale cannot make it worth less than one without, so the older ones that gave no grade count here too.
  const vague = [...undated, ...near.filter((record) => record.leftOut?.startsWith(OLDER) && !record.grade && record.date! >= oldest)]
  const guides = amountsOf(near.filter((record) => record.kind === 'guide'))
  const asked = amountsOf(near.filter((record) => record.kind === 'asking'))
  // Nobody pays more than the price at which an equal or better coin is for sale.
  const onOffer = amountsOf(comparable.filter((record) => record.kind === 'asking' && (record.exactIssue || !input.issueKnown) && record.grade && rank(record.grade) >= rank(input.grade)))
  const better = others.better ?? Infinity
  const offer = onOffer.length > 0 ? median(onOffer) : Infinity
  const heldTo = (ceiling: number) => {
    // A worse coin that sold for more than the ceiling contradicts it, so it sets no minimum.
    const minimum = others.worse !== null && others.worse <= ceiling ? others.worse : 0
    const within = (amount: number) => Math.min(Math.max(amount, minimum), ceiling)
    return (amounts: number[], spread: number) => {
      const found = median(amounts)
      const mid = within(found)
      const why = mid < found ? (ceiling === better ? 'Coins in better condition sold for less than that, so their price is the limit.' : 'Coins at least as good are for sale for less than that, so their price is the limit.') : mid > found ? 'Coins in worse condition sold for more than that, so their price is the minimum.' : null
      // One price is not an exact value, so the range is never narrower than the spread.
      return { headline: { low: within(Math.min(amounts[0]!, mid * (1 - spread))), mid, high: within(Math.max(amounts.at(-1)!, mid * (1 + spread))) }, why: why ? [why] : [] }
    }
  }
  // An offer says nothing against real sales: one low listing must not outweigh what people paid.
  const fromSales = heldTo(better)
  const fromLists = heldTo(Math.min(better, offer))
  const guess = guessFrom(others)
  // Worse coins only say what this one brings at least, so an asking price tells more.
  const onlyWorse = others.worse !== null && others.better === null
  const offered = asked.length > 0 ? asked : guess ? onOffer : []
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
    // Such a coin may have been in better or worse condition than this one, so those set the limits.
    const held = fromSales(ungraded, 0.4)
    basis = 'recent-sales'
    headline = held.headline
    reasons.push(`${recently}. Based on ${many(ungraded.length, 'recent sale')} that gave no grade, so the range is wide.`, ...held.why)
  } else if (vague.length > 0) {
    const held = fromSales(amountsOf(vague), 0.25)
    basis = 'older-sales'
    headline = held.headline
    const kind = undated.length === vague.length ? ' with no date, which may be old' : undated.length === 0 ? ' that gave no grade' : ' that gave no grade or no date'
    reasons.push(`${recently}. Based on ${many(vague.length, undated.length === 0 ? 'older sale' : 'sale')}${kind}.`, ...held.why)
  } else if (guides.length > 0) {
    const held = fromLists(guides, 0.25)
    basis = 'web-prices'
    headline = held.headline
    reasons.push(`No recent sales. Based on ${many(guides.length, 'price guide entry', 'price guide entries')}.`, ...held.why)
  } else if (guess && guess.mid <= offer && !(onlyWorse && asked.length > 0)) {
    basis = 'other-grades'
    headline = { low: guess.low, mid: guess.mid, high: Math.min(guess.high, offer) }
    reasons.push(`No sales in about this grade in the last ${OLDEST_USEFUL / 12} years.`, guess.reason)
  } else if (offered.length > 0) {
    const held = fromLists(offered, 0.25)
    basis = 'web-prices'
    headline = held.headline
    reasons.push(`No recent sales. Based on ${many(offered.length, 'asking price')}, and coins often sell for less than asked.`, ...held.why)
  }

  // The coin can always be melted, and one that is still money can be spent. The better of the two is the least it is worth.
  const floors = [
    input.melt && { value: input.melt.value, basis: 'metal-only' as const, alone: 'This is only what the metal is worth.', above: `The ${input.melt.metal} alone is worth more than collectors were paying, so the metal sets the value.` },
    input.faceValue !== null && { value: input.faceValue, basis: 'face-value' as const, alone: 'The coin is still money, so this is its face value.', above: 'The coin is still money and its face value is more than collectors were paying, so the face value counts.' },
  ].filter((floor) => floor !== null && floor !== false)
  const floor = floors.sort((a, b) => b.value - a.value)[0]
  if (floor) {
    if (!headline) {
      basis = floor.basis
      headline = { low: floor.value, mid: floor.value, high: floor.value }
      reasons.push(`${input.searched ? 'No collector prices were found.' : 'The search for collector prices has not finished.'} ${floor.alone}`)
    } else if (headline.mid < floor.value) {
      headline = { low: Math.max(headline.low, floor.value), mid: floor.value, high: Math.max(headline.high, floor.value) }
      reasons.push(floor.above)
    } else if (headline.low < floor.value) {
      headline = { ...headline, low: floor.value }
    }
  }

  if (headline) {
    if (!input.issueKnown && basis !== 'metal-only' && basis !== 'face-value') reasons.push('The exact year and mint were not matched, and those can change the price a lot.')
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
    faceValue: input.faceValue,
    droppedUntraced: input.droppedUntraced,
  }
}
