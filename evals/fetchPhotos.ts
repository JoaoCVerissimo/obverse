/**
 * Downloads the test photos. They stay out of the repository because each has its own licence.
 * Wikimedia turns away scripts that ask for full-size originals, so coins.json links to its standard sizes.
 */
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { coins, PHOTOS } from './coins.ts'

await mkdir(PHOTOS, { recursive: true })

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url, { headers: { 'User-Agent': 'obverse-eval/0.1 (https://github.com/JoaoCVerissimo/obverse)' }, signal: AbortSignal.timeout(60_000) })
  if (response.status === 429) {
    const wait = Number(response.headers.get('retry-after')) || 60
    console.log(`Wikimedia asks for a pause. Run this again in ${wait} seconds; photos already saved are kept.`)
    process.exit(1)
  }
  if (!response.ok) throw new Error(`${response.status} for ${url}`)
  // Wikimedia asks scripts to go slowly.
  await new Promise((resolve) => setTimeout(resolve, 5000))
  return Buffer.from(await response.arrayBuffer())
}

for (const coin of coins) {
  const files = { front: join(PHOTOS, `${coin.id}-front.jpg`), back: join(PHOTOS, `${coin.id}-back.jpg`) }
  if (existsSync(files.front) && existsSync(files.back)) {
    console.log(`have  ${coin.id}`)
    continue
  }
  if (coin.sheet) {
    const sheet = await download(coin.sheet)
    const { width, height } = await sharp(sheet).metadata()
    const half = Math.floor(width / 2)
    const cut = (left: number) => sharp(sheet).extract({ left, top: 0, width: half, height }).flatten({ background: '#ffffff' }).jpeg({ quality: 95 })
    await cut(0).toFile(files.front)
    await cut(width - half).toFile(files.back)
  } else {
    await writeFile(files.front, await download(coin.front!))
    await writeFile(files.back, await download(coin.back!))
  }
  console.log(`saved ${coin.id}`)
}
