import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { PushPhone } from '@planner/core'
import { generateVAPIDKeys, sendNotification, WebPushError } from 'web-push'
import { env } from './env'

interface PushKeys {
  publicKey: string
  privateKey: string
}

/** The keys that prove pushes come from this server. Made on first use and kept in the data folder. */
export function pushKeys(dataDir: string): PushKeys {
  const file = path.join(dataDir, 'push-keys.json')
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as PushKeys
  const keys = generateVAPIDKeys()
  writeFileSync(file, JSON.stringify(keys), { mode: 0o600 })
  return keys
}

/** Pushes one message. A phone the push service no longer knows is 'gone'. */
export async function pushTo(phone: PushPhone, payload: string): Promise<'sent' | 'gone' | 'failed'> {
  try {
    await sendNotification({ endpoint: phone.endpoint, keys: { p256dh: phone.p256dh, auth: phone.auth } }, payload, {
      TTL: 3600,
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
