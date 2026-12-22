import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { UserError } from './errors.ts'
import { PHOTO_DIR } from './paths.ts'

export type Side = 'front' | 'back'
export const SIDES: Side[] = ['front', 'back']

/** Large enough for the agent to zoom into a mint mark. */
const MAX_STORED = 5000
/** What the agent sees first. About 3,000 tokens a photo. */
const OVERVIEW = 1536
/** Crops are cut from the stored photo, then sized for the model. */
const CROP = 1400

export const MAX_UPLOAD_BYTES = 40 * 1024 * 1024

const run = promisify(execFile)

const isHeic = (bytes: Buffer) => bytes.length > 12 && bytes.toString('latin1', 4, 8) === 'ftyp' && /^(heic|heix|hevc|heim|heis|mif1|msf1)/.test(bytes.toString('latin1', 8, 12))

/** iPhone photos dropped in from Finder are HEIC, which sharp cannot read. macOS can. */
async function heicToJpeg(bytes: Buffer): Promise<Buffer> {
  if (process.platform !== 'darwin') {
    throw new UserError('This photo is in HEIC format, which can only be opened on a Mac.', { hint: 'Export it as JPEG and try again.' })
  }
  const base = join(tmpdir(), `obverse-${randomUUID()}`)
  try {
    await writeFile(`${base}.heic`, bytes, { mode: 0o600 })
    await run('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '95', `${base}.heic`, '--out', `${base}.jpg`], { timeout: 20_000 })
    return await readFile(`${base}.jpg`)
  } finally {
    await Promise.all([rm(`${base}.heic`, { force: true }), rm(`${base}.jpg`, { force: true })])
  }
}

/** Turns an upload into an upright JPEG with no metadata, so no GPS position is kept or sent. */
export async function normalisePhoto(bytes: Buffer): Promise<Buffer> {
  if (bytes.length > MAX_UPLOAD_BYTES) throw new UserError('This photo is over 40 MB.', { status: 413 })
  try {
    const readable = isHeic(bytes) ? await heicToJpeg(bytes) : bytes
    const upright = sharp(readable, { limitInputPixels: 120_000_000 }).rotate()
    const { width = 0, height = 0 } = await sharp(readable).metadata()
    if (Math.min(width, height) < 200) {
      throw new UserError('This photo is too small to read a coin from.', { hint: 'Use a photo at least 200 pixels wide. 1,000 or more works best.' })
    }
    return await upright
      .resize({ width: MAX_STORED, height: MAX_STORED, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 92 })
      .toBuffer()
  } catch (error) {
    if (error instanceof UserError) throw error
    throw new UserError('This file could not be opened as a photo.', { hint: 'JPEG, PNG, WebP and iPhone HEIC photos work.' })
  }
}

export const overview = (photo: Buffer) =>
  sharp(photo).resize({ width: OVERVIEW, height: OVERVIEW, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** Turns fractions of the photo into whole pixels that are always inside it. */
export function boxToPixels(box: Box, width: number, height: number) {
  const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))
  const left = Math.floor(clamp(box.x, 0, 0.98) * width)
  const top = Math.floor(clamp(box.y, 0, 0.98) * height)
  return {
    left,
    top,
    width: clamp(Math.round(clamp(box.width, 0.02, 1) * width), 1, width - left),
    height: clamp(Math.round(clamp(box.height, 0.02, 1) * height), 1, height - top),
  }
}

/** Cuts a region out of the full photo. Small regions are enlarged so fine marks stay readable. */
export async function crop(photo: Buffer, box: Box): Promise<Buffer> {
  const { width = 1, height = 1 } = await sharp(photo).metadata()
  const area = boxToPixels(box, width, height)
  const longest = Math.max(area.width, area.height)
  const target = Math.min(CROP, longest * 3)
  return sharp(photo).extract(area).resize({ width: target, height: target, fit: 'inside', kernel: 'lanczos3' }).jpeg({ quality: 90 }).toBuffer()
}

const photoPath = (coinId: string, side: Side) => join(PHOTO_DIR, `${coinId}-${side}.jpg`)

export async function savePhotos(coinId: string, photos: Record<Side, Buffer>): Promise<void> {
  await Promise.all(SIDES.map((side) => writeFile(photoPath(coinId, side), photos[side], { mode: 0o600 })))
}

export async function readPhoto(coinId: string, side: Side, width?: number): Promise<Buffer | null> {
  const path = photoPath(coinId, side)
  if (!existsSync(path)) return null
  const bytes = await readFile(path)
  return width ? sharp(bytes).resize({ width, height: width, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer() : bytes
}

export async function deletePhotos(coinId: string): Promise<void> {
  await Promise.all(SIDES.map((side) => rm(photoPath(coinId, side), { force: true })))
}
