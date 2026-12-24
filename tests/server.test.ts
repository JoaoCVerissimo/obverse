import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'

// The server reads its data folder when it is first imported, so this comes before.
process.env.OBVERSE_DATA = mkdtempSync(join(tmpdir(), 'obverse-test-'))
delete process.env.NUMISTA_API_KEY
delete process.env.OBVERSE_ANTHROPIC_KEY

const { createApp } = await import('../server/app.ts')
const { boxToPixels, crop, normalisePhoto } = await import('../server/photos.ts')
const { parseEuroRates } = await import('../server/metals.ts')
const { catalogueEntry, issueLabel, NumistaSession, plainText } = await import('../server/numista.ts')
const { updateSettings } = await import('../server/settings.ts')
const { tidy } = await import('../server/claude/appraise.ts')

const app = createApp({ port: 4747, startPhoneAccess: async () => ({ url: 'http://x', qr: '<svg/>', kept: false }) })
type Init = RequestInit & { headers?: Record<string, string> }
const call = (path: string, init: Init = {}, via: 'computer' | 'phone' = 'computer') =>
  app.fetch(new Request(`http://localhost:4747${path}`, { ...init, headers: { host: 'localhost:4747', ...init.headers } }), { via })

const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#998877' } })

afterEach(() => vi.unstubAllGlobals())

describe('who may call the server', () => {
  it('answers the app itself', async () => expect((await call('/api/settings')).status).toBe(200))
  it('refuses a rebound host name', async () => expect((await call('/api/settings', { headers: { host: 'evil.example' } })).status).toBe(403))
  it('refuses changes sent by another website', async () => {
    const response = await call('/api/settings', { method: 'PATCH', headers: { origin: 'https://evil.example', 'content-type': 'text/plain' }, body: '{"currency":"USD"}' })
    expect(response.status).toBe(403)
  })
  it('refuses a phone that has not been paired', async () => {
    expect((await call('/api/coins', {}, 'phone')).status).toBe(403)
    expect((await call('/pair?token=guess', {}, 'phone')).status).toBe(403)
  })
})

describe('keys', () => {
  it('are stored privately and never sent back', async () => {
    updateSettings({ numistaKey: 'secret-numista-key-1234' })
    const text = await (await call('/api/settings')).text()
    expect(text).not.toContain('secret-numista')
    expect(JSON.parse(text)).toMatchObject({ numistaKey: '1234', anthropicKey: null, billing: 'plan' })
    const file = join(process.env.OBVERSE_DATA!, 'settings.json')
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readFileSync(file, 'utf8')).toContain('secret-numista-key-1234')
    updateSettings({ numistaKey: null })
  })
  it('cannot switch to an API key that is not there', async () => {
    const response = await call('/api/settings', { method: 'PATCH', body: '{"billing":"api-key"}' })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ message: 'Add a Claude API key first.' })
  })
})

describe('uploads', () => {
  const send = (parts: Record<string, Blob | string>) => {
    const body = new FormData()
    for (const [name, value] of Object.entries(parts)) body.set(name, value)
    return call('/api/coins', { method: 'POST', body })
  }
  it('needs both sides', async () => expect(await (await send({ front: new Blob(['x']) })).json()).toMatchObject({ message: 'Both sides of the coin are needed.' }))
  it('explains a file that is not a photo', async () => {
    expect(await (await send({ front: new File(['hello'], 'a.jpg'), back: new File(['hello'], 'b.jpg') })).json()).toMatchObject({ message: 'This file could not be opened as a photo.' })
  })
  it('turns photos upright and removes metadata such as GPS', async () => {
    const original = await picture(400, 300).withExif({ IFD0: { ImageDescription: 'taken at home' }, IFD3: { GPSLatitudeRef: 'N' } }).withMetadata({ orientation: 6 }).jpeg().toBuffer()
    const clean = await normalisePhoto(original)
    expect(await sharp(clean).metadata()).toMatchObject({ width: 300, height: 400, format: 'jpeg' })
    expect((await sharp(clean).metadata()).exif).toBeUndefined()
  })
  it('refuses a tiny photo', async () => {
    await expect(normalisePhoto(await picture(100, 100).png().toBuffer())).rejects.toThrow('too small')
  })
})

describe('zoom', () => {
  it('always stays inside the photo', () => {
    for (const box of [{ x: 0.9, y: 0.9, width: 1, height: 1 }, { x: 1, y: 1, width: 0, height: 0 }, { x: 0, y: 0, width: 1, height: 1 }]) {
      const area = boxToPixels(box, 1000, 600)
      expect(area.left + area.width).toBeLessThanOrEqual(1000)
      expect(area.top + area.height).toBeLessThanOrEqual(600)
      expect(Math.min(area.width, area.height)).toBeGreaterThan(0)
    }
  })
  it('enlarges a small region', async () => {
    const zoomed = await crop(await picture(1000, 1000).jpeg().toBuffer(), { x: 0.4, y: 0.8, width: 0.2, height: 0.1 })
    expect(await sharp(zoomed).metadata()).toMatchObject({ width: 600, height: 300 })
  })
})

describe('Numista', () => {
  const answer = (status: number, body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })))
  it('asks only once for the same entry in one session', async () => {
    answer(200, { id: 1, title: '5 Francs', something_new: true })
    const session = new NumistaSession('key')
    await Promise.all([session.type(1), session.type(1)])
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it.each([
    [401, 'rejected the API key'],
    [404, 'no entry'],
    [429, 'refused the request'],
    [500, 'error 500'],
  ])('explains error %d', async (status, message) => {
    answer(status, {})
    await expect(new NumistaSession('key').type(1)).rejects.toThrow(message)
  })
  it('refuses an answer in an unknown form', async () => {
    answer(200, { surprise: true })
    await expect(new NumistaSession('key').type(1)).rejects.toThrow('form this app does not know')
  })
  it('takes the only issue of a coin its owner chose, and never guesses otherwise', async () => {
    const issues = (count: number) => vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json(url.endsWith('/issues') ? Array.from({ length: count }, (_, index) => ({ id: 70 + index, year: 1968 + index })) : { id: 1, title: '50 Escudos' })))
    const issueOf = async (chosenByOwner: boolean) => (await catalogueEntry(new NumistaSession('key'), 1, null, chosenByOwner)).issueId
    issues(1)
    expect(await issueOf(true)).toBe(70)
    // The agent left it open, perhaps because the year it read is not the one listed.
    expect(await issueOf(false)).toBeNull()
    issues(2)
    expect(await issueOf(true)).toBeNull()
  })
  it('names issues for people', () => {
    expect(issueLabel({ id: 1, year: 1824, mint_letter: 'R', comment: 'Rio de Janeiro' })).toBe('1824 · R · Rio de Janeiro')
    expect(issueLabel({ id: 1, min_year: 1100, max_year: 1120 })).toBe('1100–1120')
    expect(issueLabel({ id: 1 })).toBe('Undated')
  })
  it('strips HTML from comments', () => expect(plainText('1858<br /><a href="x"><img src="y"></a>Rare &amp; nice')).toBe('1858\nRare & nice'))
})

it('reads the ECB exchange rates', () => {
  expect(parseEuroRates("<Cube currency='USD' rate='1.0690'/><Cube currency='GBP' rate='0.83609'/>")).toEqual({ EUR: 1, USD: 1.069, GBP: 0.83609 })
  expect(() => parseEuroRates('<html>blocked</html>')).toThrow()
})

it('repairs a grade outside its own range and drops invented catalogue ids', () => {
  const appraisal = {
    identity: { numistaTypeId: 5, numistaIssueId: 6, alternatives: [{ title: 'x', numistaTypeId: 7, whyNot: 'y' }] },
    condition: { grade: 'xf', lowest: 'f', highest: 'vf' },
  } as unknown as Parameters<typeof tidy>[0]
  expect(tidy(appraisal, false)).toMatchObject({
    identity: { numistaTypeId: null, numistaIssueId: null, alternatives: [{ numistaTypeId: null }] },
    condition: { grade: 'xf', lowest: 'f', highest: 'xf' },
  })
  expect(tidy(appraisal, true).identity.numistaTypeId).toBe(5)
})
