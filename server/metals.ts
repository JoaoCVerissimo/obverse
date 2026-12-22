/** Metal spot prices and exchange rates. Both sources are free and need no key. */
const TROY_OUNCE = 31.1034768
const FRESH_FOR = 15 * 60_000

export type Metal = 'gold' | 'silver' | 'platinum' | 'palladium'
const SYMBOL: Record<Metal, string> = { gold: 'XAU', silver: 'XAG', platinum: 'XPT', palladium: 'XPD' }

const memory = new Map<string, { at: number; value: Promise<unknown> }>()

function remember<T>(key: string, load: () => Promise<T>): Promise<T> {
  const known = memory.get(key)
  if (known && Date.now() - known.at < FRESH_FOR) return known.value as Promise<T>
  const value = load()
  memory.set(key, { at: Date.now(), value })
  // A failure must not be remembered.
  value.catch(() => memory.delete(key))
  return value
}

async function get(url: string): Promise<Response> {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) })
  if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`)
  return response
}

/** Units of each currency per one euro, from the European Central Bank. */
const euroRates = () =>
  remember('ecb', async () => {
    const xml = await (await get('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml')).text()
    return parseEuroRates(xml)
  })

export function parseEuroRates(xml: string): Record<string, number> {
  const rates: Record<string, number> = { EUR: 1 }
  for (const [, code, rate] of xml.matchAll(/currency='([A-Z]{3})'\s+rate='([\d.]+)'/g)) rates[code!] = Number(rate)
  if (!rates.USD) throw new Error('The European Central Bank sent no exchange rates')
  return rates
}

/** Null when the currency is not one the ECB publishes. */
export async function convert(amount: number, from: string, to: string): Promise<number | null> {
  if (from === to) return amount
  const rates = await euroRates()
  const fromRate = rates[from.toUpperCase()]
  const toRate = rates[to.toUpperCase()]
  return fromRate && toRate ? (amount / fromRate) * toRate : null
}

export async function pricePerGram(metal: Metal, currency: string): Promise<{ price: number; asOf: string }> {
  const spot = await remember(metal, async () => (await get(`https://api.gold-api.com/price/${SYMBOL[metal]}`)).json() as Promise<{ price: number; updatedAt: string }>)
  if (!(spot.price > 0)) throw new Error('The metal price service sent no price')
  const price = await convert(spot.price / TROY_OUNCE, 'USD', currency)
  if (price === null) throw new Error(`No exchange rate for ${currency}`)
  return { price, asOf: spot.updatedAt }
}
