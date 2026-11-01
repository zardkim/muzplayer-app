import { session, type Session } from 'electron'
import { settings, update } from './settings'

// The muzplayer server the app talks to. The app's own session (persist:muzplayer) keeps the
// login, the service worker and the downloads, apart from any browser on the PC.

export const PARTITION = 'persist:muzplayer'
export const MIN_SERVER = '0.16.1' // below this the tray and shortcuts can't drive the player (src/native.ts)
const TIMEOUT_MS = 4000

export interface Probe {
  ok: boolean
  origin: string
  version?: string
  error?: 'unreachable' | 'not_muzplayer' | 'cert_untrusted'
  cert?: { host: string; fingerprint: string; issuer: string; subject: string }
}

export const appSession = (): Session => session.fromPartition(PARTITION)

// a self-signed certificate (https on the LAN) the user hasn't trusted yet: kept for the question
const untrusted = new Map<string, Probe['cert']>()

/** Chromium checks certificates as usual; one the user trusted for that host (by its fingerprint)
 *  is let through, and only that one. */
export function setupCertificates() {
  appSession().setCertificateVerifyProc((req, callback) => {
    if (req.errorCode === 0) return callback(-3) // valid: Chromium's own verdict
    const trusted = settings().trustedCerts[req.hostname]
    if (trusted && trusted === req.certificate.fingerprint) return callback(0)
    untrusted.set(req.hostname, {
      host: req.hostname,
      fingerprint: req.certificate.fingerprint,
      issuer: req.certificate.issuerName,
      subject: req.certificate.subjectName,
    })
    callback(-2)
  })
}

export function trustCertificate(host: string, fingerprint: string) {
  update({ trustedCerts: { ...settings().trustedCerts, [host]: fingerprint } })
  untrusted.delete(host)
}

/** Is a muzplayer server answering at `origin`? Its version when it is. */
export async function probe(origin: string): Promise<Probe> {
  const host = new URL(origin).hostname
  untrusted.delete(host)
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await appSession().fetch(`${origin}/api/v1/config`, { signal: ctrl.signal, cache: 'no-store' })
    const data = (await res.json().catch(() => null)) as { version?: string; locales?: unknown } | null
    if (!res.ok || !data || !Array.isArray(data.locales)) return { ok: false, origin, error: 'not_muzplayer' }
    return { ok: true, origin, version: data.version }
  } catch {
    const cert = untrusted.get(host)
    return cert ? { ok: false, origin, error: 'cert_untrusted', cert } : { ok: false, origin, error: 'unreachable' }
  } finally {
    clearTimeout(timer)
  }
}

/** The first saved server that answers (LAN address first, then the outside one, as saved). */
export async function firstReachable(): Promise<Probe | null> {
  for (const origin of settings().servers) {
    const result = await probe(origin)
    if (result.ok) return result
  }
  return null
}

/** Puts `origin` first in the list (the one used last is tried first next time). */
export function remember(origin: string) {
  update({ servers: [origin, ...settings().servers.filter((s) => s !== origin)] })
}

export function forget(origin: string) {
  update({ servers: settings().servers.filter((s) => s !== origin) })
}

/** "0.16.1" >= "0.16.0" */
export function atLeast(version: string | undefined, min: string): boolean {
  if (!version) return false
  const a = version.split(/[.-]/).map((x) => parseInt(x, 10) || 0)
  const b = min.split('.').map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== b[i]) return (a[i] ?? 0) > b[i]
  return true
}
