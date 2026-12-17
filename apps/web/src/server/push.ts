import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { PushPhone } from '@planner/core'
import { generateVAPIDKeys, sendNotification, WebPushError } from 'web-push'
import { env } from './env'

interface PushKeys {
  publicKey: string
  privateKey: string
}

const keysByFolder = new Map<string, PushKeys>()

/** The keys that prove pushes come from this server. Made on first use, kept in the data folder and in memory. */
export function pushKeys(dataDir: string): PushKeys {
  const known = keysByFolder.get(dataDir)
  if (known) return known
  const file = path.join(dataDir, 'push-keys.json')
  const keys = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as PushKeys) : generateVAPIDKeys()
  if (!existsSync(file)) writeFileSync(file, JSON.stringify(keys), { mode: 0o600 })
  keysByFolder.set(dataDir, keys)
  return keys
}

/** Pushes one message. A phone the push service no longer knows is 'gone'. */
export async function pushTo(phone: PushPhone, payload: string): Promise<'sent' | 'gone' | 'failed'> {
  try {
    await sendNotification({ endpoint: phone.endpoint, keys: { p256dh: phone.p256dh, auth: phone.auth } }, payload, {
      TTL: 3600,
      timeout: 10_000,
      urgency: 'high',
      vapidDetails: { subject: env.appUrl, ...pushKeys(env.dataDir) },
    })
    return 'sent'
  } catch (error) {
    const status = error instanceof WebPushError ? error.statusCode : null
    if (status === 404 || status === 410) return 'gone'
    console.error('Pushing to a phone failed:', status ?? (error as Error).name)
    return 'failed'
  }
}
