/**
 * Client for the Numista catalogue (https://en.numista.com/api/doc/).
 *
 * Numista's terms allow keeping their ids but not their data. So nothing from
 * here is written to disk: a NumistaSession remembers answers only while one
 * evaluation or one page view is running, then it is thrown away.
 */
import { z } from 'zod'
import { GRADES, type CatalogueEntry, type Currency, type GradePrice } from '../shared/types.ts'
import { UserError } from './errors.ts'
import { countNumistaCall } from './settings.ts'

const BASE = 'https://api.numista.com/v3'

// Only the fields we use. Unknown fields are ignored, because the API adds new ones.
const Named = z.object({ name: z.string() })
const Side = z.object({
  description: z.string().optional(),
  lettering: z.string().optional(),
  picture: z.string().optional(),
  thumbnail: z.string().optional(),
  picture_copyright: z.string().optional(),
})
const Reference = z.object({ catalogue: z.object({ code: z.string() }), number: z.string() })

const SearchResult = z.object({
  count: z.number(),
  types: z.array(
    z.object({
      id: z.number(),
      title: z.string(),
      issuer: Named.optional(),
      min_year: z.number().optional(),
      max_year: z.number().optional(),
    }),
  ),
})

const Type = z.object({
  id: z.number(),
  title: z.string(),
  url: z.string().optional(),
  issuer: Named.optional(),
  min_year: z.number().optional(),
  max_year: z.number().optional(),
  ruler: z.array(Named).optional(),
  value: z.object({ text: z.string().optional() }).optional(),
  demonetization: z.object({ is_demonetized: z.boolean() }).optional(),
  shape: z.string().optional(),
  composition: z.object({ text: z.string().optional() }).optional(),
  weight: z.number().optional(),
  size: z.number().optional(),
  thickness: z.number().optional(),
  orientation: z.string().optional(),
  obverse: Side.optional(),
  reverse: Side.optional(),
  edge: Side.optional(),
  mints: z.array(Named).optional(),
  comments: z.string().optional(),
  references: z.array(Reference).optional(),
})
export type NumistaType = z.infer<typeof Type>

const Issue = z.object({
  id: z.number(),
  is_dated: z.boolean().optional(),
  year: z.number().optional(),
  gregorian_year: z.number().optional(),
  min_year: z.number().optional(),
  max_year: z.number().optional(),
  mint_letter: z.string().optional(),
  mintage: z.number().optional(),
  comment: z.string().optional(),
})
export type NumistaIssue = z.infer<typeof Issue>

const grade = z.enum(GRADES)
const Prices = z.object({ currency: z.string(), prices: z.array(z.object({ grade, price: z.number() })) })

const Sale = z.object({
  auction_house: Named,
  auction_title: z.string(),
  auction_date: z.string(),
  lot_number: z.string().optional(),
  lot_url: z.string().optional(),
  issue_id: z.number().nullable(),
  grade: grade.optional(),
  grade_details: z.string().optional(),
  price: z
    .object({
      amount: z.number(),
      currency: z.string(),
      premium_included: z.boolean().nullable().optional(),
      converted_amount: z.number().optional(),
    })
    .optional(),
})
const Sales = z.object({ sales_count: z.number(), sales_records: z.array(Sale) })
export type NumistaSale = z.infer<typeof Sale>

export class NumistaSession {
  readonly #key: string
  readonly #answers = new Map<string, Promise<unknown>>()

  constructor(key: string) {
    this.#key = key
  }

  search(input: { query: string; issuer?: string | undefined; year?: string | undefined }) {
    const params = new URLSearchParams({ q: input.query, category: 'coin', order: 'relevance', count: '20' })
    if (input.year) params.set('date', input.year)
    return this.#get(`/types?${params}`, SearchResult)
  }

  type = (id: number) => this.#get(`/types/${id}`, Type)
  issues = (id: number) => this.#get(`/types/${id}/issues`, z.array(Issue))
  prices = (typeId: number, issueId: number, currency: Currency) => this.#get(`/types/${typeId}/issues/${issueId}/prices?currency=${currency}`, Prices)
  sales = (typeId: number, currency: Currency) => this.#get(`/types/${typeId}/sales_records?currency=${currency}&count=500`, Sales)

  #get<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    const known = this.#answers.get(path)
    if (known) return known as Promise<T>
    const answer = this.#fetch(path, schema)
    this.#answers.set(path, answer)
    answer.catch(() => this.#answers.delete(path))
    return answer
  }

  async #fetch<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    let response: Response
    try {
      response = await fetch(BASE + path, { headers: { 'Numista-API-Key': this.#key }, signal: AbortSignal.timeout(20_000) })
    } catch {
      throw new UserError('Numista did not answer.', { hint: 'Check your connection and try again.', status: 502 })
    }
    countNumistaCall()
    if (response.status === 401) throw new UserError('Numista rejected the API key.', { hint: 'Check the key in Settings.', status: 401 })
    if (response.status === 404) throw new UserError('Numista has no entry with this id.', { status: 404 })
    if (response.status === 429) {
      throw new UserError('Numista refused the request: too many at once, or this month’s limit is used up.', { hint: 'The free plan allows 2,000 requests a month.', status: 429 })
    }
    if (!response.ok) throw new UserError(`Numista answered with error ${response.status}.`, { status: 502 })
    const parsed = schema.safeParse(await response.json())
    if (!parsed.success) throw new UserError('Numista sent an answer in a form this app does not know.', { status: 502 })
    return parsed.data
  }
}

/** Free check that a key works, used by Settings. */
export async function testNumistaKey(key: string): Promise<void> {
  await new NumistaSession(key).type(420)
}

export const plainText = (html: string) =>
  html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\n{2,}/g, '\n')
    .trim()

const yearRange = (from?: number, to?: number) => (from === undefined ? null : to === undefined || to === from ? String(from) : `${from}–${to}`)

export function issueLabel(issue: NumistaIssue): string {
  const year = issue.year ?? issue.gregorian_year
  const parts = [year !== undefined ? String(year) : (yearRange(issue.min_year, issue.max_year) ?? 'Undated'), issue.mint_letter, issue.comment && plainText(issue.comment)]
  return parts.filter(Boolean).join(' · ')
}

export async function catalogueEntry(session: NumistaSession, typeId: number, issueId: number | null, chosenByOwner: boolean): Promise<CatalogueEntry> {
  const [type, issues] = await Promise.all([session.type(typeId), session.issues(typeId)])
  // An owner who chose a coin with a single issue has chosen that issue too.
  const issue = issues.find((candidate) => candidate.id === issueId) ?? (chosenByOwner && issues.length === 1 ? issues[0]! : null)
  const image = (side: z.infer<typeof Side> | undefined) => {
    const url = side?.thumbnail ?? side?.picture
    return url ? { url, copyright: side?.picture_copyright ?? null } : null
  }
  return {
    typeId,
    issueId: issue?.id ?? null,
    url: type.url ?? `https://en.numista.com/${typeId}`,
    title: type.title,
    issuer: type.issuer?.name ?? null,
    years: yearRange(type.min_year, type.max_year),
    composition: type.composition?.text ?? null,
    weight: type.weight ?? null,
    diameter: type.size ?? null,
    thickness: type.thickness ?? null,
    shape: type.shape ?? null,
    edge: type.edge?.description ?? null,
    orientation: type.orientation ?? null,
    ruler: type.ruler?.map((ruler) => ruler.name).join(', ') || null,
    mints: type.mints?.map((mint) => mint.name) ?? [],
    references: type.references?.map((reference) => `${reference.catalogue.code}# ${reference.number}`) ?? [],
    demonetized: type.demonetization?.is_demonetized ?? null,
    mintage: issue?.mintage ?? null,
    frontImage: image(type.obverse),
    backImage: image(type.reverse),
    issues: issues.map((candidate) => ({ id: candidate.id, label: issueLabel(candidate), mintage: candidate.mintage ?? null })),
  }
}

export async function cataloguePrices(
  session: NumistaSession,
  typeId: number,
  issueId: number | null,
  currency: Currency,
): Promise<{ estimates: GradePrice[]; sales: NumistaSale[] }> {
  const [prices, sales] = await Promise.all([
    issueId === null ? null : session.prices(typeId, issueId, currency),
    session.sales(typeId, currency),
  ])
  return { estimates: prices?.currency === currency ? prices.prices : [], sales: sales.sales_records }
}
