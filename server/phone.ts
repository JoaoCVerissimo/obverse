/**
 * Lets a phone on the same Wi-Fi use the app, so photos come straight from its camera.
 *
 * Off until the owner turns it on. While it is on, a second listener accepts
 * only browsers that opened the QR code, which carries a fresh random token.
 *
 * It turns off after two hours, unless the owner keeps it on for the Android app.
 * Then the token and address are saved, so it comes back when Obverse restarts,
 * until the owner turns it off. That forgets the token and disconnects every phone.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { RequestListener, Server } from 'node:http'
import { createServer } from 'node:http'
import { networkInterfaces } from 'node:os'
import QRCode from 'qrcode'
import type { PhoneAccess } from '../shared/types.ts'
import { UserError } from './errors.ts'
import { getSettings, updateSettings } from './settings.ts'

const TURN_OFF_AFTER = 2 * 60 * 60_000
const LOOK_AGAIN_AFTER = 30_000
export const PHONE_COOKIE = 'obverse_phone'

let active: { server: Server; token: string; address: string; origin: string; url: string; qr: string; timer: NodeJS.Timeout | null } | null = null

export const phoneOrigin = (): string | null => active?.origin ?? null

export function phoneAccess(): PhoneAccess | null {
  const kept = getSettings().keptPhone !== null
  if (active && isHere(active.address)) return { url: active.url, qr: active.qr, kept }
  return kept ? { url: null, qr: null, kept } : null
}

export function isPhoneToken(candidate: string | undefined): boolean {
  if (!active || !candidate) return false
  const given = Buffer.from(candidate)
  const expected = Buffer.from(active.token)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

const addresses = () =>
  Object.entries(networkInterfaces()).flatMap(([name, found]) =>
    (found ?? []).filter((address) => address.family === 'IPv4' && !address.internal && !address.address.startsWith('169.254.')).map((address) => ({ name, address: address.address })),
  )

const isHere = (address: string) => addresses().some((entry) => entry.address === address)

/** The address other devices on the home network can reach. Wi-Fi (en0) first. */
function localAddress(): string | null {
  const found = addresses()
  const isPrivate = (address: string) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address)
  return (found.find((entry) => entry.name === 'en0') ?? found.find((entry) => isPrivate(entry.address)))?.address ?? null
}

async function listen(listener: RequestListener, port: number, address: string, token: string): Promise<void> {
  const server = createServer(listener)
  await new Promise<void>((resolve, reject) => {
    server.once('error', () => reject(new UserError(`Port ${port} is already in use.`, { hint: 'Close the other program that uses it, or start Obverse with another PORT.', status: 409 })))
    // Only this address, not every interface, so a VPN or a virtual machine cannot reach it.
    server.listen(port, address, resolve)
  })
  const origin = `http://${address}:${port}`
  const url = `${origin}/pair?token=${token}`
  active = { server, token, address, origin, url, qr: await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }), timer: null }
}

/** Turns access on, or moves it to the computer's new address. A kept phone keeps its token. */
export async function startPhone(listener: RequestListener, port: number): Promise<PhoneAccess> {
  const now = phoneAccess()
  if (now?.url) return now
  const address = localAddress()
  if (!address) throw new UserError('This computer is not on a network.', { hint: 'Connect it to the same Wi-Fi as your phone.', status: 409 })
  const { keptPhone } = getSettings()
  close()
  await listen(listener, port, address, keptPhone?.token ?? randomBytes(24).toString('base64url'))
  if (keptPhone) updateSettings({ keptPhone: { ...keptPhone, address } })
  else active!.timer = setTimeout(stopPhone, TURN_OFF_AFTER).unref()
  return phoneAccess()!
}

/** Keeps the phone connected from now on, or goes back to two hours. */
export function keepPhone(keep: boolean): PhoneAccess {
  if (!active) throw new UserError('No phone is connected.', { hint: 'Choose Connect a phone first.', status: 409 })
  if (active.timer) clearTimeout(active.timer)
  active.timer = keep ? null : setTimeout(stopPhone, TURN_OFF_AFTER).unref()
  updateSettings({ keptPhone: keep ? { token: active.token, address: active.address } : null })
  return phoneAccess()!
}

let complained = false

/**
 * Brings a kept phone back after a restart, and keeps checking. It listens only at
 * the address the phone knows, because Wi-Fi can come up after Obverse does, and
 * because on another network, such as a café's, nothing should be listening.
 */
export async function resumePhone(listener: RequestListener, port: number): Promise<void> {
  const { keptPhone } = getSettings()
  if (keptPhone && active && !isHere(keptPhone.address)) close()
  if (keptPhone && !active && isHere(keptPhone.address)) {
    await listen(listener, port, keptPhone.address, keptPhone.token).catch((error: UserError) => {
      if (!complained) console.error(`Your phone cannot connect. ${error.message}`)
      complained = true
    })
  }
  setTimeout(() => void resumePhone(listener, port), LOOK_AGAIN_AFTER).unref()
}

function close(): void {
  if (!active) return
  if (active.timer) clearTimeout(active.timer)
  active.server.close()
  active.server.closeAllConnections()
  active = null
}

/** Turns access off and forgets every phone. */
export function stopPhone(): void {
  close()
  if (getSettings().keptPhone) updateSettings({ keptPhone: null })
}

/** Closes the listener when Obverse quits. A kept phone can come back next time. */
export const closePhone = close
