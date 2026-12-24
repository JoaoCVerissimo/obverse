import { mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

process.env.OBVERSE_DATA = mkdtempSync(join(tmpdir(), 'obverse-phone-'))

// Loopback addresses stand in for the home network, so the listener is real.
const network = vi.hoisted(() => ({ address: '127.0.0.1' as string | null }))
vi.mock('node:os', async (original) => ({
  ...(await original<typeof import('node:os')>()),
  networkInterfaces: () => (network.address ? { en0: [{ family: 'IPv4', internal: false, address: network.address }] } : {}),
}))

const { createApp } = await import('../server/app.ts')
const phone = await import('../server/phone.ts')
const { publicSettings } = await import('../server/settings.ts')

const port = await new Promise<number>((resolve) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as AddressInfo
    probe.close(() => resolve(port))
  })
})
const listener = (_: unknown, response: import('node:http').ServerResponse) => void response.end('here')
const answers = (address: string) => fetch(`http://${address}:${port}/`).then((response) => response.text(), () => null)
const token = (url: string | null) => new URL(url!).searchParams.get('token')!
const app = createApp({ port: 4747, startPhoneAccess: () => phone.startPhone(listener, port) })
const call = (path: string, init: RequestInit, via: 'computer' | 'phone', host: string) => app.fetch(new Request(`http://${host}${path}`, { ...init, headers: { host, ...init.headers } }), { via })

afterEach(() => {
  vi.useRealTimers()
  phone.stopPhone()
  network.address = '127.0.0.1'
})

it('turns off by itself after two hours unless it is kept', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await phone.startPhone(listener, port)
  vi.advanceTimersByTime(2 * 60 * 60_000 + 1)
  expect(phone.phoneAccess()).toBeNull()

  await phone.startPhone(listener, port)
  phone.keepPhone(true)
  vi.advanceTimersByTime(48 * 60 * 60_000)
  expect(phone.phoneAccess()).toMatchObject({ kept: true })
  phone.keepPhone(false)
  vi.advanceTimersByTime(2 * 60 * 60_000 + 1)
  expect(phone.phoneAccess()).toBeNull()
})

it('brings a kept phone back after a restart, with the same code', async () => {
  const { url } = await phone.startPhone(listener, port)
  phone.keepPhone(true)
  phone.closePhone()
  expect(await answers('127.0.0.1')).toBeNull()
  await phone.resumePhone(listener, port)
  expect(await answers('127.0.0.1')).toBe('here')
  expect(phone.phoneAccess()).toMatchObject({ url, kept: true })
})

it('does not come back when it was not kept', async () => {
  await phone.startPhone(listener, port)
  phone.closePhone()
  await phone.resumePhone(listener, port)
  expect(await answers('127.0.0.1')).toBeNull()
})

it('listens on no other network, and moves only when asked', async () => {
  const { url } = await phone.startPhone(listener, port)
  phone.keepPhone(true)
  network.address = '127.0.0.2'
  expect(phone.phoneAccess()).toEqual({ url: null, qr: null, kept: true })
  await phone.resumePhone(listener, port)
  expect([await answers('127.0.0.1'), await answers('127.0.0.2')]).toEqual([null, null])

  const moved = await phone.startPhone(listener, port)
  expect(await answers('127.0.0.2')).toBe('here')
  // The same token, so a phone that finds the new address needs nothing else.
  expect(token(moved.url)).toBe(token(url))
})

it('forgets every phone when it is turned off', async () => {
  const { url } = await phone.startPhone(listener, port)
  phone.keepPhone(true)
  phone.stopPhone()
  expect(phone.phoneAccess()).toBeNull()
  expect(readFileSync(join(process.env.OBVERSE_DATA!, 'settings.json'), 'utf8')).not.toContain(token(url))
  expect(token((await phone.startPhone(listener, port)).url)).not.toBe(token(url))
})

it('is for the computer to decide, and never shows the token elsewhere', async () => {
  const { url } = await phone.startPhone(listener, port)
  const keep = { method: 'PATCH', body: '{"keep":true}' }
  const host = `127.0.0.1:${port}`
  const paired = await call(`/pair?token=${token(url)}`, {}, 'phone', host)
  const cookie = paired.headers.get('set-cookie')!.split(';')[0]!
  expect((await call('/api/coins', { headers: { cookie } }, 'phone', host)).status).toBe(200)
  expect((await call('/api/phone', { ...keep, headers: { cookie } }, 'phone', host)).status).toBe(401)
  expect(await (await call('/api/phone', keep, 'computer', 'localhost:4747')).json()).toMatchObject({ kept: true })
  expect(JSON.stringify(publicSettings(true))).not.toContain(token(url))
})
