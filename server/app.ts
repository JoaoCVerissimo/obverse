import Anthropic from '@anthropic-ai/sdk'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getCookie, setCookie } from 'hono/cookie'
import { streamSSE } from 'hono/streaming'
import { z } from 'zod'
import { CURRENCIES, GRADES, type CoinReport, type OwnerInput, type PhoneAccess, type ProgressEvent } from '../shared/types.ts'
import { UserError } from './errors.ts'
import { getJob, runningJobFor, startEvaluation, startWebPrices, type Job } from './evaluate.ts'
import { testNumistaKey } from './numista.ts'
import { isPhoneToken, keepPhone, PHONE_COOKIE, phoneAccess, phoneOrigin, stopPhone } from './phone.ts'
import { deletePhotos, MAX_UPLOAD_BYTES, normalisePhoto, readPhoto } from './photos.ts'
import { buildReport } from './report.ts'
import { getSettings, publicSettings, updateSettings, type Settings } from './settings.ts'
import { deleteCoin, getCoin, listCoins, saveCoin } from './store.ts'

/** Which listener a request came in on. Set by server/index.ts, never by the client. */
export type Via = 'computer' | 'phone'
export interface Env {
  Bindings: { via: Via }
}

export interface AppOptions {
  port: number
  startPhoneAccess: () => Promise<PhoneAccess>
}

const Correction = z.object({
  grade: z.enum(GRADES).nullable().optional(),
  numistaTypeId: z.number().int().positive().nullable().optional(),
  numistaIssueId: z.number().int().positive().nullable().optional(),
})
const Key = z.string().trim().min(8).max(300).regex(/^[\x21-\x7e]+$/)
const SettingsPatch = z.object({
  billing: z.enum(['plan', 'api-key']).optional(),
  anthropicKey: Key.nullable().optional(),
  numistaKey: Key.nullable().optional(),
  currency: z.enum(CURRENCIES).optional(),
  months: z.number().int().min(1).max(60).optional(),
})

async function read<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null))
  if (!parsed.success) throw new UserError('This request is not valid.')
  return parsed.data
}

/** Listing models is free, so a key can be checked without spending anything. */
async function testAnthropicKey(apiKey: string): Promise<void> {
  try {
    await new Anthropic({ apiKey, authToken: null, maxRetries: 1, timeout: 15_000 }).models.list({ limit: 1 })
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) throw new UserError('Claude rejected this API key.', { hint: 'Copy it again from the Claude Console.', status: 401 })
    throw new UserError('The key could not be checked right now.', { hint: 'Check your connection and try again.', status: 502 })
  }
}

const positive = (value: FormDataEntryValue | null, max: number): number | null => {
  if (typeof value !== 'string' || value.trim() === '') return null
  const number = Number(value.replace(',', '.'))
  if (!(number > 0 && number < max)) throw new UserError('Weight and diameter must be positive numbers.')
  return number
}

function ownerInput(form: FormData): OwnerInput {
  const note = form.get('note')
  return {
    weightGrams: positive(form.get('weight'), 5000),
    diameterMm: positive(form.get('diameter'), 500),
    note: typeof note === 'string' && note.trim() ? note.trim().slice(0, 500) : null,
  }
}

function savedCoin(id: string) {
  const coin = getCoin(id)
  if (!coin) throw new UserError('This coin is not in your collection.', { status: 404 })
  return coin
}

export function createApp(options: AppOptions) {
  const app = new Hono<Env>()
  const ownOrigins = new Set([`http://localhost:${options.port}`, `http://127.0.0.1:${options.port}`])

  app.onError((error, c) => {
    if (error instanceof UserError) return c.json({ message: error.message, hint: error.hint }, error.status)
    console.error('[api]', error)
    return c.json({ message: 'Something went wrong on this computer.', hint: 'The details are in the terminal running Obverse.' }, 500)
  })

  // Any website open in the browser can send requests to localhost. Host stops DNS
  // rebinding, and Origin stops other sites from changing or starting anything.
  app.use(async (c, next) => {
    const allowed = c.env.via === 'phone' ? new Set([phoneOrigin()]) : ownOrigins
    if (!allowed.has(`http://${c.req.header('host')}`)) return c.text('Unknown address.', 403)
    const origin = c.req.header('origin')
    if (c.req.method !== 'GET' && origin !== undefined && !allowed.has(origin)) return c.text('Requests from other sites are not allowed.', 403)
    return next()
  })

  app.get('/pair', (c) => {
    if (c.env.via !== 'phone' || !isPhoneToken(c.req.query('token'))) return c.text('This code is no longer valid. Scan the one on your computer again.', 403)
    // The server decides how long the token lasts, so the cookie only has to outlive it.
    setCookie(c, PHONE_COOKIE, c.req.query('token')!, { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 365 * 24 * 60 * 60 })
    return c.redirect('/')
  })

  const api = new Hono<Env>()

  api.use(async (c, next) => {
    if (c.env.via === 'phone' && !isPhoneToken(getCookie(c, PHONE_COOKIE))) throw new UserError('This phone is not connected any more.', { hint: 'Scan the code on your computer again.', status: 401 })
    c.header('Cache-Control', 'no-store')
    return next()
  })

  const onlyOnComputer = (c: Context<Env>) => {
    if (c.env.via === 'phone') throw new UserError('This can only be changed on the computer running Obverse.', { status: 401 })
  }

  // ------------------------------------------------------------ settings
  api.get('/settings', (c) => c.json(publicSettings(c.env.via === 'computer')))
  api.patch('/settings', async (c) => {
    onlyOnComputer(c)
    const patch = await read(c, SettingsPatch)
    if (patch.anthropicKey) await testAnthropicKey(patch.anthropicKey)
    if (patch.numistaKey) await testNumistaKey(patch.numistaKey)
    const changes = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as Partial<Settings>
    // Saving a Claude key means "use it". Removing it goes back to the plan.
    if (patch.anthropicKey !== undefined && patch.billing === undefined) changes.billing = patch.anthropicKey ? 'api-key' : 'plan'
    const next = { ...getSettings(), ...changes }
    if (next.billing === 'api-key' && !next.anthropicKey) throw new UserError('Add a Claude API key first.')
    updateSettings(changes)
    return c.json(publicSettings(true))
  })

  // ------------------------------------------------------------ phone
  api.get('/phone', (c) => {
    onlyOnComputer(c)
    return c.json(phoneAccess())
  })
  api.post('/phone', async (c) => {
    onlyOnComputer(c)
    return c.json(await options.startPhoneAccess())
  })
  api.patch('/phone', async (c) => {
    onlyOnComputer(c)
    return c.json(keepPhone((await read(c, z.object({ keep: z.boolean() }))).keep))
  })
  api.delete('/phone', (c) => {
    onlyOnComputer(c)
    stopPhone()
    return c.json(null)
  })

  // ------------------------------------------------------------ coins
  api.get('/coins', (c) => c.json(listCoins()))

  api.post('/coins', bodyLimit({ maxSize: 2 * MAX_UPLOAD_BYTES + 100_000, onError: (c) => c.json({ message: 'These photos are too large.', hint: 'Each photo can be up to 40 MB.' }, 413) }), async (c) => {
    const form = await c.req.formData()
    const [front, back] = [form.get('front'), form.get('back')]
    if (!(front instanceof File) || !(back instanceof File)) throw new UserError('Both sides of the coin are needed.')
    const owner = ownerInput(form)
    const photos = {
      front: await normalisePhoto(Buffer.from(await front.arrayBuffer())),
      back: await normalisePhoto(Buffer.from(await back.arrayBuffer())),
    }
    return c.json({ jobId: startEvaluation(photos, owner).id }, 202)
  })

  api.get('/coins/:id', async (c) => {
    const coin = savedCoin(c.req.param('id'))
    return c.json({ ...(await buildReport(coin, getSettings())), runningJob: runningJobFor(coin.id)?.id ?? null } satisfies CoinReport)
  })

  api.patch('/coins/:id', async (c) => {
    const coin = savedCoin(c.req.param('id'))
    const patch = await read(c, Correction)
    const correction = { ...coin.correction }
    if (patch.grade !== undefined) correction.grade = patch.grade
    if (patch.numistaTypeId !== undefined) {
      // Another coin has other issues, so an old choice of year does not carry over.
      correction.numistaTypeId = patch.numistaTypeId
      correction.numistaIssueId = null
    }
    if (patch.numistaIssueId !== undefined) correction.numistaIssueId = patch.numistaIssueId
    const updated = { ...coin, correction }
    saveCoin(updated)
    return c.json(await buildReport(updated, getSettings()))
  })

  api.delete('/coins/:id', async (c) => {
    const { id } = savedCoin(c.req.param('id'))
    deleteCoin(id)
    await deletePhotos(id)
    return c.json({ deleted: true })
  })

  api.get('/coins/:id/photos/:side', async (c) => {
    const { id } = savedCoin(c.req.param('id'))
    const side = c.req.param('side')
    if (side !== 'front' && side !== 'back') return c.notFound()
    const width = Number(c.req.query('w'))
    const photo = await readPhoto(id, side, width >= 40 && width <= 2400 ? Math.round(width) : undefined)
    if (!photo) return c.notFound()
    // A photo never changes once saved, and its address contains a random id.
    c.header('Cache-Control', 'private, max-age=31536000, immutable')
    return c.body(new Uint8Array(photo), 200, { 'Content-Type': 'image/jpeg' })
  })

  api.post('/coins/:id/examine', async (c) => {
    const coin = savedCoin(c.req.param('id'))
    const owner = ownerInput(await c.req.formData())
    const [front, back] = await Promise.all([readPhoto(coin.id, 'front'), readPhoto(coin.id, 'back')])
    if (!front || !back) throw new UserError('The photos of this coin are missing.', { hint: 'Add the coin again with new photos.', status: 404 })
    return c.json({ jobId: startEvaluation({ front, back }, owner, coin).id }, 202)
  })

  api.post('/coins/:id/web-prices', (c) => c.json({ jobId: startWebPrices(c.req.param('id')).id }, 202))

  // ------------------------------------------------------------ jobs
  const job = (id: string): Job => {
    const found = getJob(id)
    if (!found) throw new UserError('This examination is no longer running.', { hint: 'If it finished, the coin is in your collection.', status: 404 })
    return found
  }

  api.get('/jobs/:id/events', (c) => {
    const current = job(c.req.param('id'))
    return streamSSE(c, async (stream) => {
      let sent = 0
      await stream.writeSSE({ data: JSON.stringify({ type: 'running', seconds: Math.round((Date.now() - current.startedAt) / 1000) } satisfies ProgressEvent) })
      let wake = () => {}
      const listener = () => wake()
      current.listeners.add(listener)
      stream.onAbort(() => {
        current.listeners.delete(listener)
        wake()
      })
      // Every event is replayed from the start, so a reload or a dropped connection loses nothing.
      while (!stream.aborted) {
        while (sent < current.events.length) await stream.writeSSE({ data: JSON.stringify(current.events[sent++]) })
        if (current.finished) break
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 15_000)
          wake = () => {
            clearTimeout(timer)
            resolve()
          }
          if (sent < current.events.length) wake()
        })
        if (sent === current.events.length && !current.finished) await stream.write(': still here\n\n')
      }
      current.listeners.delete(listener)
    })
  })
  api.get('/jobs/:id/report', (c) => {
    const { report } = job(c.req.param('id'))
    if (!report) throw new UserError('This examination has not finished.', { status: 409 })
    return c.json(report)
  })
  api.delete('/jobs/:id', (c) => {
    job(c.req.param('id')).controller.abort()
    return c.json({ stopped: true })
  })

  api.notFound((c) => c.json({ message: 'Unknown address.' }, 404))
  app.route('/api', api)
  return app
}

