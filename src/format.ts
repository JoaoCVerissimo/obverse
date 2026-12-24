import type { Coin, Confidence, Valuation } from '../shared/types.ts'

export function money(amount: number, currency: string): string {
  const digits = Math.abs(amount) < 100 ? 2 : 0
  return new Intl.NumberFormat(undefined, { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(amount)
}
export const number = (value: number, digits = 2) => new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(value)

/** Sale dates can be a day, a month or only a year. */
export function saleDate(date: string | null): string {
  if (!date) return 'No date'
  const [year, month, day] = date.split('-').map(Number)
  if (!month) return String(year)
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', ...(day ? { day: 'numeric' } : {}), timeZone: 'UTC' }).format(Date.UTC(year!, month - 1, day ?? 1))
}

export const CONFIDENCE_TEXT: Record<Confidence, string> = { high: 'High confidence', medium: 'Medium confidence', low: 'Low confidence' }
export const BASIS_TEXT: Record<Valuation['basis'], string> = {
  'recent-sales': 'From recent sales',
  'catalogue-estimate': 'From the catalogue',
  'older-sales': 'From older sales',
  'other-grades': 'From sales in other grades',
  'web-prices': 'From listed prices',
  'metal-only': 'Metal only',
  'face-value': 'Face value only',
  none: 'No price found',
}

export const photoUrl = (coin: Pick<Coin, 'id'>, side: 'front' | 'back', width?: number) => `/api/coins/${coin.id}/photos/${side}${width ? `?w=${width}` : ''}`
