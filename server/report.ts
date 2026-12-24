/** Builds the page for one coin from what is saved plus what is live: catalogue, sales, metal. */
import type { Appraisal, CatalogueEntry, Coin, CoinReport, Currency, Grade, GradePrice, PriceRecord, Strike, Valuation } from '../shared/types.ts'
import { UserError } from './errors.ts'
import { convert, pricePerGram } from './metals.ts'
import { catalogueEntry, cataloguePrices, NumistaSession, type NumistaSale } from './numista.ts'
import type { Settings } from './settings.ts'
import { euroFaceValue, readMetal, valueCoin } from './valuation.ts'

const messageOf = (error: unknown, fallback: string) => (error instanceof UserError ? error.message : fallback)

/** A correction to another coin also drops the agent's issue, which belonged to the old one. */
export function effectiveIds(coin: Coin): { typeId: number | null; issueId: number | null } {
  const { identity } = coin.appraisal
  const typeId = coin.correction.numistaTypeId ?? identity.numistaTypeId
  const sameType = typeId === identity.numistaTypeId
  return { typeId, issueId: coin.correction.numistaIssueId ?? (sameType ? identity.numistaIssueId : null) }
}

export const effectiveGrade = (coin: Coin): Grade => coin.correction.grade ?? coin.appraisal.condition.grade

const isProof = (label: string) => /\bproof\b/i.test(label)
const chosenIssue = (catalogue: CatalogueEntry | null) => catalogue?.issues.find((issue) => issue.id === catalogue.issueId) ?? null

/** The agent judged the strike of the coin it chose. Once the owner chooses another, the catalogue tells. */
function effectiveStrike(coin: Coin, catalogue: CatalogueEntry | null): Strike {
  const { strike } = coin.appraisal.identity
  const { numistaTypeId, numistaIssueId } = coin.correction
  if (!catalogue || (numistaTypeId === null && numistaIssueId === null)) return strike
  const issue = chosenIssue(catalogue)
  if (isProof(catalogue.title)) return 'proof'
  if (issue && catalogue.issues.some(({ label }) => isProof(label))) return isProof(issue.label) ? 'proof' : 'ordinary'
  return numistaTypeId === null ? strike : 'ordinary'
}

/** Whether the saved web prices were searched for the coin as it is now, not for the one before a correction. */
function webPricesFit(coin: Coin, catalogue: CatalogueEntry | null): boolean {
  const { identity } = coin.appraisal
  const now = effectiveIds(coin)
  const then = coin.webPricesFor ?? { typeId: identity.numistaTypeId, issueId: identity.numistaIssueId }
  if (now.typeId !== then.typeId) return false
  if (now.issueId === then.issueId) return true
  // Without an issue the search went by the year the agent read.
  return then.issueId === null && identity.year !== null && Boolean(chosenIssue(catalogue)?.label.startsWith(identity.year))
}

/** What to search prices for: the agent's answer with the owner's corrections in it. Not saved, because it holds catalogue data. */
export async function correctedAppraisal(coin: Coin, settings: Settings): Promise<Appraisal> {
  const { appraisal, correction } = coin
  const corrected: Appraisal = { ...appraisal, condition: { ...appraisal.condition, grade: effectiveGrade(coin) } }
  const { typeId, issueId } = effectiveIds(coin)
  if ((correction.numistaTypeId === null && correction.numistaIssueId === null) || typeId === null || !settings.numistaKey) return corrected
  const entry = await catalogueEntry(new NumistaSession(settings.numistaKey), typeId, issueId, correction.numistaTypeId !== null)
  const { identity, specs } = appraisal
  return {
    ...corrected,
    identity: { ...identity, title: entry.title, issuer: entry.issuer ?? identity.issuer, year: chosenIssue(entry)?.label ?? identity.year, mintMark: null, strike: effectiveStrike(coin, entry) },
    specs: { ...specs, composition: entry.composition ?? specs.composition },
  }
}

/** Null when there is no exchange rate. */
type Exchange = (amount: number, from: string) => Promise<number | null>

async function saleRecord(sale: NumistaSale, issueId: number | null, exchange: Exchange): Promise<PriceRecord | null> {
  if (!sale.price) return null
  const amount = sale.price.converted_amount ?? (await exchange(sale.price.amount, sale.price.currency))
  // A price of 0 means the lot did not sell or the price is missing.
  if (amount === null || amount <= 0) return null
  const premium = sale.price.premium_included === false ? 'before buyer’s premium' : null
  return {
    source: sale.auction_house.name,
    title: [sale.auction_title, sale.lot_number && `lot ${sale.lot_number}`].filter(Boolean).join(', '),
    url: sale.lot_url ?? null,
    date: sale.auction_date,
    grade: sale.grade ?? null,
    gradeNote: [sale.grade_details, premium].filter(Boolean).join(', ') || null,
    amount,
    original: { amount: sale.price.amount, currency: sale.price.currency },
    kind: 'auction',
    exactIssue: issueId !== null && sale.issue_id === issueId,
    // The catalogue lists proofs as their own issue, so the issue already tells them apart.
    strike: null,
    leftOut: null,
  }
}

async function webRecord(price: Coin['webPrices'][number], strike: Strike, exchange: Exchange): Promise<PriceRecord | null> {
  const amount = await exchange(price.amount, price.currency)
  if (amount === null) return null
  // A proof and an ordinary coin of the same year are different coins to a buyer.
  return { ...price, exactIssue: price.exactIssue && (price.strike ?? strike) === strike, amount, original: { amount: price.amount, currency: price.currency }, gradeNote: null, leftOut: null }
}

async function meltValue(coin: Coin, catalogue: CatalogueEntry | null, currency: Currency): Promise<Valuation['melt']> {
  const { specs } = coin.appraisal
  // Once a catalogue entry is chosen it decides the metal, even when it says "no precious metal".
  const metal = catalogue?.composition ? readMetal(catalogue.composition) : specs.metal !== 'none' && specs.fineness ? { metal: specs.metal, fineness: specs.fineness } : null
  const weight = coin.owner.weightGrams ?? catalogue?.weight ?? specs.weightGrams
  if (!metal || !weight) return null
  const { price, asOf } = await pricePerGram(metal.metal, currency)
  const pureGrams = weight * metal.fineness
  return { metal: metal.metal, pureGrams, pricePerGram: price, value: pureGrams * price, asOf }
}

/** Null for a coin that may be a copy, or one the catalogue says is no longer money. */
async function faceValue(coin: Coin, catalogue: CatalogueEntry | null, currency: Currency): Promise<number | null> {
  const { identity, authenticityConcern } = coin.appraisal
  // After a correction to another coin, the agent's denomination belongs to the old one.
  if (authenticityConcern || catalogue?.demonetized || coin.correction.numistaTypeId !== null) return null
  const euros = euroFaceValue(identity.denomination, identity.year)
  return euros === null ? null : convert(euros, 'EUR', currency).catch(() => null)
}

function measurementWarnings(coin: Coin, catalogue: CatalogueEntry | null): string[] {
  const warnings: string[] = []
  const compare = (name: string, unit: string, measured: number | null, official: number | null, tolerance: number) => {
    if (!measured || !official) return
    const difference = (measured - official) / official
    if (Math.abs(difference) > tolerance) {
      warnings.push(`Your ${name} is ${measured} ${unit}, but this coin should be ${official} ${unit}. That can mean another type, heavy wear or a copy.`)
    }
  }
  compare('weight', 'g', coin.owner.weightGrams, catalogue?.weight ?? coin.appraisal.specs.weightGrams, 0.05)
  compare('diameter', 'mm', coin.owner.diameterMm, catalogue?.diameter ?? coin.appraisal.specs.diameterMm, 0.04)
  return warnings
}

export async function buildReport(coin: Coin, settings: Settings, session?: NumistaSession | null, droppedUntraced = 0): Promise<CoinReport> {
  const { currency } = settings
  const numista = session === undefined ? (settings.numistaKey ? new NumistaSession(settings.numistaKey) : null) : session
  const { typeId, issueId } = effectiveIds(coin)
  const warnings: string[] = []

  let catalogue: CatalogueEntry | null = null
  let estimates: GradePrice[] = []
  let sales: NumistaSale[] = []
  if (numista && typeId !== null) {
    try {
      catalogue = await catalogueEntry(numista, typeId, issueId, coin.correction.numistaTypeId !== null)
      ;({ estimates, sales } = await cataloguePrices(numista, typeId, catalogue.issueId, currency))
    } catch (error) {
      warnings.push(`${messageOf(error, 'The catalogue could not be read.')} Catalogue prices are missing from this page.`)
    }
  }

  const strike = effectiveStrike(coin, catalogue)
  const webPrices = webPricesFit(coin, catalogue) ? coin.webPrices : []
  if (webPrices.length < coin.webPrices.length) warnings.push('The web prices found earlier were for another version or year of this coin, so they are left out. Search the web again to price this one.')
  const knownIssue = catalogue?.issueId ?? null
  let unconverted = 0
  const exchange: Exchange = async (amount, from) => {
    const converted = await convert(amount, from, currency).catch(() => null)
    if (converted === null) unconverted += 1
    return converted
  }
  const [auctionRecords, webRecords, melt, face] = await Promise.all([
    Promise.all(sales.map((sale) => saleRecord(sale, knownIssue, exchange))),
    Promise.all(webPrices.map((price) => webRecord(price, strike, exchange))),
    meltValue(coin, catalogue, currency).catch(() => {
      warnings.push('The metal price is not available right now, so the value of the metal is missing.')
      return null
    }),
    faceValue(coin, catalogue, currency),
  ])
  if (unconverted > 0) warnings.push(`${unconverted === 1 ? '1 price in another currency is' : `${unconverted} prices in other currencies are`} left out, because no exchange rate was found.`)
  warnings.push(...measurementWarnings(coin, catalogue))

  const { condition, identity } = coin.appraisal
  const corrected = coin.correction.grade
  const typeChosenByHand = coin.correction.numistaTypeId !== null
  return {
    coin,
    catalogue,
    strike,
    warnings,
    valuation: valueCoin({
      currency,
      months: settings.months,
      now: new Date(),
      strike,
      grade: effectiveGrade(coin),
      lowest: corrected ?? condition.lowest,
      highest: corrected ?? condition.highest,
      gradeConfidence: corrected ? 'high' : condition.confidence,
      identityConfidence: typeChosenByHand ? 'high' : identity.confidence,
      // Without a catalogue, a year read from the coin is what ties a price to it. A type that never had one has nothing to miss.
      issueKnown: catalogue ? knownIssue !== null : identity.year !== null || identity.undated,
      estimates,
      records: [...auctionRecords, ...webRecords].filter((record) => record !== null),
      melt,
      faceValue: face,
      searched: Boolean(coin.webPricesAt) || catalogue !== null,
      problems: condition.problems.map((problem) => problem.kind.replace('-', ' ')),
      droppedUntraced,
    }),
  }
}
