/**
 * Lets a phone on the same Wi-Fi use the app, so photos come straight from its camera.
 *
 * Off until the owner turns it on. While it is on, a second listener accepts
 * only browsers that opened the QR code, which carries a fresh random token.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { RequestListener, Server } from 'node:http'
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import QRCode from 'qrcode'
import { UserError } from './errors.ts'

const TURN_OFF_AFTER = 2 * 60 * 60_000
export const PHONE_COOKIE = 'obverse_phone'

export interface PhoneAccess {
  url: string
  qr: string
}

let active: { server: Server; token: string; origin: string; access: PhoneAccess; timer: NodeJS.Timeout } | null = null

export const phoneAccess = (): PhoneAccess | null => active?.access ?? null
export const phoneOrigin = (): string | null => active?.origin ?? null

export function isPhoneToken(candidate: string | undefined): boolean {
  if (!active || !candidate) return false
  const given = Buffer.from(candidate)
  const expected = Buffer.from(active.token)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** The address other devices on the home network can reach. Wi-Fi (en0) first. */
function localAddress(): string | null {
  const found = Object.entries(networkInterfaces()).flatMap(([name, addresses]) =>
    (addresses ?? []).filter((address) => address.family === 'IPv4' && !address.internal && !address.address.startsWith('169.254.')).map((address) => ({ name, address: address.address })),
  )
  const isPrivate = (address: string) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address)
  return (found.find((entry) => entry.name === 'en0') ?? found.find((entry) => isPrivate(entry.address)))?.address ?? null
}

export async function startPhone(listener: RequestListener, port: number): Promise<PhoneAccess> {
  if (active) return active.access
  const address = localAddress()
  if (!address) throw new UserError('This computer is not on a network.', { hint: 'Connect it to the same Wi-Fi as your phone.', status: 409 })
  const server = createServer(listener)
  await new Promise<void>((resolve, reject) => {
    server.once('error', () => reject(new UserError(`Port ${port} is already in use.`, { hint: 'Close the other program that uses it, or start Obverse with another PORT.', status: 409 })))
    // Only this address, not every interface, so a VPN or a virtual machine cannot reach it.
    server.listen(port, address, resolve)
  })
  const token = randomBytes(24).toString('base64url')
  const origin = `http://${address}:${port}`
  const url = `${origin}/pair?token=${token}`
  const qr = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
  active = { server, token, origin, access: { url, qr }, timer: setTimeout(stopPhone, TURN_OFF_AFTER).unref() }
  return active.access
}

export function stopPhone(): void {
  if (!active) return
  clearTimeout(active.timer)
  active.server.close()
  active.server.closeAllConnections()
  active = null
}
