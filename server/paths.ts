import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))

/** Everything personal lives here and is git-ignored. */
export const DATA_DIR = resolve(process.env.OBVERSE_DATA ?? join(ROOT, 'data'))
export const PHOTO_DIR = join(DATA_DIR, 'photos')

mkdirSync(PHOTO_DIR, { recursive: true, mode: 0o700 })
