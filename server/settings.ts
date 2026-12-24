import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { CURRENCIES, type PublicSettings } from '../shared/types.ts'
import { DATA_DIR } from './paths.ts'

const SettingsSchema = z.object({
  billing: z.enum(['plan', 'api-key']).default('plan'),
  anthropicKey: z.string().nullable().default(null),
  numistaKey: z.string().nullable().default(null),
  currency: z.enum(CURRENCIES).default('EUR'),
  months: z.number().int().min(1).max(60).default(12),
  /** A phone that stays connected, see phone.ts. The address is where the phone looks for this computer. */
  keptPhone: z.object({ token: z.string(), address: z.string() }).nullable().default(null),
  /** Calls to Numista, to warn before the free plan's monthly limit. */
  numistaCalls: z.object({ month: z.string(), count: z.number().int() }).default({ month: '', count: 0 }),
})
export type Settings = z.infer<typeof SettingsSchema>

const FILE = join(DATA_DIR, 'settings.json')

let current: Settings = load()

function load(): Settings {
  if (!existsSync(FILE)) return SettingsSchema.parse({})
  return SettingsSchema.parse(JSON.parse(readFileSync(FILE, 'utf8')))
}

function save(): void {
  // Write beside the file and rename, so a crash cannot leave half a file.
  const temporary = `${FILE}.tmp`
  writeFileSync(temporary, JSON.stringify(current, null, 2), { mode: 0o600 })
  chmodSync(temporary, 0o600)
  renameSync(temporary, FILE)
}

/** Keys set in the environment win over saved ones. */
export function getSettings(): Settings {
  return {
    ...current,
    anthropicKey: process.env.OBVERSE_ANTHROPIC_KEY ?? current.anthropicKey,
    numistaKey: process.env.NUMISTA_API_KEY ?? current.numistaKey,
  }
}

export function updateSettings(patch: Partial<Settings>): Settings {
  current = SettingsSchema.parse({ ...current, ...patch })
  save()
  return getSettings()
}

const thisMonth = () => new Date().toISOString().slice(0, 7)

export function countNumistaCall(): void {
  const month = thisMonth()
  const count = current.numistaCalls.month === month ? current.numistaCalls.count + 1 : 1
  updateSettings({ numistaCalls: { month, count } })
}

const lastFour = (key: string | null) => (key ? key.slice(-4) : null)

export function publicSettings(canEdit: boolean): PublicSettings {
  const settings = getSettings()
  return {
    billing: settings.billing,
    anthropicKey: lastFour(settings.anthropicKey),
    numistaKey: lastFour(settings.numistaKey),
    currency: settings.currency,
    months: settings.months,
    numistaCallsThisMonth: settings.numistaCalls.month === thisMonth() ? settings.numistaCalls.count : 0,
    canEdit,
  }
}
