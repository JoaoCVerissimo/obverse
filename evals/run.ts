/**
 * Runs the agent on coins whose answer is known. Uses your plan or key, as set in Settings.
 *
 *   pnpm eval                 every coin
 *   pnpm eval pataco-1814     some coins
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Appraisal } from '../shared/types.ts'
import { appraise } from '../server/claude/appraise.ts'
import { NumistaSession } from '../server/numista.ts'
import { ROOT } from '../server/paths.ts'
import { normalisePhoto } from '../server/photos.ts'
import { getSettings } from '../server/settings.ts'
import { coins, PHOTOS, type EvalCoin } from './coins.ts'

const AT_ONCE = 3

export function check(found: Appraisal, expect: EvalCoin['expect']): Record<string, boolean> {
  const { identity, specs } = found
  const near = (value: number | null, target: number, tolerance: number) => value !== null && Math.abs(value - target) <= tolerance
  return {
    issuer: identity.issuer.toLowerCase().includes(expect.issuer.toLowerCase()),
    denomination: new RegExp(expect.denomination, 'i').test(`${identity.denomination} ${identity.title}`),
    year: identity.year?.trim() === expect.year,
    metal: specs.metal === expect.metal,
    ...(expect.fineness === null ? {} : { fineness: near(specs.fineness, expect.fineness, 0.003) }),
    ...(expect.weight === null ? {} : { weight: near(specs.weightGrams, expect.weight, expect.weight * 0.02) }),
  }
}

const wanted = process.argv.slice(2)
const chosen = wanted.length > 0 ? coins.filter((coin) => wanted.includes(coin.id)) : coins
const settings = getSettings()
const results: { id: string; passed: boolean; line: string; detail: unknown }[] = []

async function run(coin: EvalCoin): Promise<void> {
  const load = async (side: string) => normalisePhoto(await readFile(join(PHOTOS, `${coin.id}-${side}.jpg`)))
  try {
    const { output, run } = await appraise({
      settings,
      photos: { front: await load('front'), back: await load('back') },
      owner: { weightGrams: null, diameterMm: null, note: null },
      catalogue: settings.numistaKey ? new NumistaSession(settings.numistaKey) : null,
      signal: AbortSignal.timeout(240_000),
      onAction: () => {},
    })
    const checks = check(output, coin.expect)
    const wrong = Object.entries(checks).flatMap(([name, right]) => (right ? [] : [name]))
    const { grade, lowest, highest } = output.condition
    const line = `${output.identity.title}, ${output.identity.year}, ${grade} (${lowest}–${highest}), ${output.identity.confidence} confidence, ${run.seconds} s, $${run.apiCostUsd.toFixed(2)}`
    results.push({ id: coin.id, passed: wrong.length === 0, line: wrong.length ? `${line}\n      wrong: ${wrong.join(', ')}` : line, detail: { output, run, checks } })
  } catch (error) {
    results.push({ id: coin.id, passed: false, line: error instanceof Error ? error.message : String(error), detail: null })
  }
  const last = results.at(-1)!
  console.log(`${last.passed ? 'PASS' : 'FAIL'}  ${last.id}: ${last.line}`)
}

const queue = [...chosen]
await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let coin = queue.shift(); coin; coin = queue.shift()) await run(coin) }))

const folder = join(ROOT, 'evals/results')
await mkdir(folder, { recursive: true })
const file = join(folder, `${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
await writeFile(file, JSON.stringify(results, null, 2))
console.log(`\n${results.filter((result) => result.passed).length} of ${results.length} right. Details: ${file}`)
process.exitCode = results.every((result) => result.passed) ? 0 : 1
