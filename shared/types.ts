/**
 * The shapes shared by the server, the agent and the browser.
 *
 * Two rules decide what goes where:
 *  - The agent reports what it SEES (AppraisalSchema). It is never asked for a price.
 *  - Money (Valuation) is computed by plain code in server/valuation.ts, from
 *    records that each carry a source.
 */
import { z } from 'zod'

// ---------------------------------------------------------------- grades

/** The seven steps used by the Numista catalogue, worst to best. */
export const GRADES = ['g', 'vg', 'f', 'vf', 'xf', 'au', 'unc'] as const
export type Grade = (typeof GRADES)[number]

export const GRADE_INFO: Record<Grade, { short: string; name: string; sheldon: string; meaning: string }> = {
  g: { short: 'G', name: 'Good', sheldon: '4–6', meaning: 'Heavily worn. The outline of the design survives, the detail does not.' },
  vg: { short: 'VG', name: 'Very good', sheldon: '8–10', meaning: 'Well worn, but the main features are clear.' },
  f: { short: 'F', name: 'Fine', sheldon: '12–15', meaning: 'Even wear. All lettering is readable, fine detail is mostly gone.' },
  vf: { short: 'VF', name: 'Very fine', sheldon: '20–35', meaning: 'Moderate wear on the high points. Most detail is still there.' },
  xf: { short: 'XF', name: 'Extremely fine', sheldon: '40–45', meaning: 'Light wear on the highest points only.' },
  au: { short: 'AU', name: 'About uncirculated', sheldon: '50–58', meaning: 'A trace of friction. Most of the mint lustre remains.' },
  unc: { short: 'UNC', name: 'Uncirculated', sheldon: '60–70', meaning: 'No wear at all. Bag marks are allowed.' },
}

/** The same design is often sold twice: in base metal for circulation, and as a proof in silver or gold for many times the price. */
export const STRIKES = ['ordinary', 'proof'] as const
export type Strike = (typeof STRIKES)[number]

// ---------------------------------------------------------------- what the agent returns

const confidence = z.enum(['high', 'medium', 'low'])
export type Confidence = z.infer<typeof confidence>

export const AppraisalSchema = z.object({
  photos: z.object({
    isCoin: z.boolean().describe('False when the photos do not show a coin, token or medal.'),
    sameCoin: z.boolean().describe('False when the two photos clearly show two different coins.'),
    swapped: z.boolean().describe('True when the photo labelled FRONT shows the reverse and BACK shows the obverse.'),
    quality: z.enum(['good', 'usable', 'poor']),
    advice: z.string().nullable().describe('One sentence on how to retake the photos, only if that would change the result.'),
  }),
  identity: z.object({
    title: z.string().describe('Short catalogue-style name, e.g. "5 Francs - Semeuse".'),
    issuer: z.string().describe('Country or issuing authority, in English.'),
    denomination: z.string(),
    year: z.string().nullable().describe('The date exactly as read on the coin, or null if it cannot be read.'),
    undated: z.boolean().describe('True when this type never carried a date, like most medieval coins. False when it has one, even if it is too worn to read.'),
    mintMark: z.string().nullable(),
    strike: z.enum(STRIKES).describe('proof: mirror-like fields with a frosted design and square rims, made for collectors. ordinary: everything else, including uncirculated coins from mint sets.'),
    ruler: z.string().nullable().describe('Ruler or period, if it applies.'),
    numistaTypeId: z.number().int().nullable().describe('Catalogue type id. Only an id returned by a catalogue tool.'),
    numistaIssueId: z.number().int().nullable().describe('Catalogue issue id for this year and mint. Only an id returned by a catalogue tool.'),
    confidence,
    evidence: z.array(z.string()).describe('What on the coin supports this identity. 2 to 5 short items.'),
    alternatives: z
      .array(
        z.object({
          title: z.string(),
          numistaTypeId: z.number().int().nullable(),
          whyNot: z.string().describe('What separates it from the chosen coin.'),
        }),
      )
      .describe('Other coins it could be. Empty when there is no realistic alternative.'),
  }),
  specs: z.object({
    composition: z.string().nullable().describe('Metal, e.g. "Silver (.835)".'),
    metal: z.enum(['gold', 'silver', 'platinum', 'palladium', 'none']).describe('The precious metal, or none.'),
    fineness: z.number().min(0).max(1).nullable().describe('Fraction of precious metal, e.g. 0.835. Null when metal is none.'),
    weightGrams: z.number().nullable(),
    diameterMm: z.number().nullable(),
    thicknessMm: z.number().nullable(),
    edge: z.string().nullable(),
    mintage: z.number().int().nullable().describe('For this exact year and mint.'),
    source: z.enum(['catalogue', 'web', 'knowledge']).describe('Where these specs came from.'),
  }),
  condition: z.object({
    grade: z.enum(GRADES).describe('Best single estimate.'),
    lowest: z.enum(GRADES).describe('Worst grade the photos allow.'),
    highest: z.enum(GRADES).describe('Best grade the photos allow.'),
    confidence,
    front: z.string().describe('Wear and marks seen on the front, naming the places. One or two sentences.'),
    back: z.string().describe('Wear and marks seen on the back, naming the places. One or two sentences.'),
    problems: z
      .array(
        z.object({
          kind: z.enum(['cleaned', 'scratched', 'holed', 'mounted', 'bent', 'corroded', 'edge-damage', 'tooled', 'other']),
          detail: z.string(),
        }),
      )
      .describe('Only damage that lowers the price beyond normal wear. Usually empty.'),
  }),
  checks: z
    .array(z.string())
    .describe('Things the owner should check by hand (weight, magnet, edge) that photos cannot settle. 0 to 4 items.'),
  authenticityConcern: z.string().nullable().describe('A specific visible reason to suspect a copy, or null.'),
  notes: z.string().nullable().describe('What makes this coin interesting to a collector: rarity of the year, variety, history. Two sentences at most.'),
})
export type Appraisal = z.infer<typeof AppraisalSchema>

// ---------------------------------------------------------------- money

export const CURRENCIES = ['EUR', 'USD', 'GBP'] as const
export type Currency = (typeof CURRENCIES)[number]

export type SaleKind = 'auction' | 'sold' | 'asking' | 'guide'

/** One price somebody can check. */
export interface PriceRecord {
  source: string
  title: string
  url: string | null
  /** YYYY-MM-DD, or only YYYY-MM or YYYY when the source says no more. */
  date: string | null
  grade: Grade | null
  gradeNote: string | null
  /** In the valuation's currency. */
  amount: number
  original: { amount: number; currency: string }
  kind: SaleKind
  /** Same year and mint as this coin, not only the same type. */
  exactIssue: boolean
  /** Null when the source does not say. */
  strike: Strike | null
  /** Used in the average, or the reason it was left out. */
  leftOut: string | null
}

export interface GradePrice {
  grade: Grade
  price: number
}

export interface Valuation {
  currency: Currency
  computedAt: string
  /** The answer. Null when no source had a usable price. */
  headline: { low: number; mid: number; high: number } | null
  basis: 'recent-sales' | 'catalogue-estimate' | 'older-sales' | 'other-grades' | 'web-prices' | 'metal-only' | 'face-value' | 'none'
  confidence: Confidence
  /** Plain sentences on how the number was reached and what weakens it. */
  reasons: string[]
  sales: {
    months: number
    used: number
    average: number | null
    median: number | null
    records: PriceRecord[]
  }
  estimates: GradePrice[]
  melt: { metal: string; pureGrams: number; pricePerGram: number; value: number; asOf: string } | null
  /** What the coin can still be spent for, in the valuation's currency. */
  faceValue: number | null
  /** Web prices the agent reported that could not be traced to a page it opened. */
  droppedUntraced: number
}

// ---------------------------------------------------------------- catalogue data, shown live and never stored

export interface CatalogueEntry {
  typeId: number
  issueId: number | null
  url: string
  title: string
  issuer: string | null
  years: string | null
  composition: string | null
  weight: number | null
  diameter: number | null
  thickness: number | null
  shape: string | null
  edge: string | null
  orientation: string | null
  ruler: string | null
  mints: string[]
  references: string[]
  demonetized: boolean | null
  mintage: number | null
  frontImage: { url: string; copyright: string | null } | null
  backImage: { url: string; copyright: string | null } | null
  issues: { id: number; label: string; mintage: number | null }[]
}

// ---------------------------------------------------------------- saved coins

export interface OwnerInput {
  /** Measured by the owner. Outranks every other source. */
  weightGrams: number | null
  diameterMm: number | null
  note: string | null
}

/** Corrections made by hand. They win over the agent. */
export interface Correction {
  grade: Grade | null
  numistaTypeId: number | null
  numistaIssueId: number | null
}

export interface Coin {
  id: string
  createdAt: string
  owner: OwnerInput
  appraisal: Appraisal
  correction: Correction
  /** Prices found on the web by the agent. Catalogue prices are never saved (see README, "Numista's licence"). */
  webPrices: WebPrice[]
  webPricesAt: string | null
  /** The catalogue ids that search was for. Missing on older coins, which were always searched as the agent saw them. */
  webPricesFor?: { typeId: number | null; issueId: number | null }
  run: RunInfo
}

export interface RunInfo {
  model: string
  billing: 'plan' | 'api-key'
  seconds: number
  /** What the same tokens cost at API prices. On a plan nothing is charged. */
  apiCostUsd: number
  turns: number
}

export interface WebPrice {
  source: string
  title: string
  url: string
  date: string | null
  grade: Grade | null
  amount: number
  currency: string
  kind: SaleKind
  exactIssue: boolean
  strike: Strike | null
}

export interface CoinReport {
  coin: Coin
  catalogue: CatalogueEntry | null
  /** As the agent saw it, or as the catalogue says for a coin the owner chose. */
  strike: Strike
  valuation: Valuation
  /** Problems worth telling the owner, such as a catalogue that did not answer. */
  warnings: string[]
  /** A price search still running for this coin. */
  runningJob?: string | null
}

// ---------------------------------------------------------------- live progress

export type ProgressEvent =
  /** Always first. Seconds are sent, not a time, because a phone's clock can differ. */
  | { type: 'running'; seconds: number }
  | { type: 'step'; step: 'photos' | 'identify' | 'prices' | 'value'; state: 'start' | 'done' | 'skipped'; note?: string }
  | { type: 'action'; text: string }
  | { type: 'done'; coinId: string }
  /** With the coin's id when it is saved in spite of the error. */
  | { type: 'error'; message: string; hint?: string; coinId?: string }

// ---------------------------------------------------------------- phone

export interface PhoneAccess {
  /** The link in the QR code. Null while this computer is not at the address the phone knows. */
  url: string | null
  qr: string | null
  /** Stays on until the owner turns it off, instead of for two hours. */
  kept: boolean
}

// ---------------------------------------------------------------- settings

export interface PublicSettings {
  billing: 'plan' | 'api-key'
  /** Last four characters only. The key itself never goes back to the browser. */
  anthropicKey: string | null
  numistaKey: string | null
  currency: Currency
  months: number
  numistaCallsThisMonth: number
  /** False on a phone: keys can only be changed on the computer itself. */
  canEdit: boolean
}
