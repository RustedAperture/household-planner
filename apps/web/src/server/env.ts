import path from 'node:path'
import { CHATGPT_FILE_HOSTS } from './file-hosts'

const isProduction = process.env.NODE_ENV === 'production'

function appUrl() {
  const url = new URL(process.env.APP_URL || 'http://localhost:3000')
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !isLocal) throw new Error('APP_URL must start with https://. Passkeys do not work without it.')
  return url
}

function secret() {
  const value = process.env.AUTH_SECRET
  if (value && value.length >= 32) return value
  if (isProduction) throw new Error('Set AUTH_SECRET to at least 32 random characters. "openssl rand -base64 32" makes one.')
  return 'only-for-development-never-for-real-use'
}

function folder(name: 'DATA_DIR' | 'MIGRATIONS_DIR', inDevelopment: string) {
  const value = process.env[name]
  if (value) return path.resolve(/* turbopackIgnore: true */ value)
  if (isProduction) throw new Error(`Set ${name}. "pnpm start" does this for you.`)
  return path.join(/* turbopackIgnore: true */ process.cwd(), inDevelopment)
}

/** Settings are read when first used, so building the app needs none of them. */
export const env = {
  get appUrl() { return appUrl().origin },
  get host() { return appUrl().hostname },
  get mcpUrl() { return `${appUrl().origin}/mcp` },
  get secret() { return secret() },
  get dataDir() { return folder('DATA_DIR', '../../data') },
  get migrationsDir() { return folder('MIGRATIONS_DIR', '../../packages/database/migrations') },
  /** Where agents keep files people attach. Photos are only downloaded from these. */
  get agentFileHosts() { return process.env.AGENT_FILE_HOSTS ? process.env.AGENT_FILE_HOSTS.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean) : CHATGPT_FILE_HOSTS },
  /** Only for tests: "host:port" pairs the recipe import may fetch although they are not public. */
  get importPrivateHosts() { return (process.env.IMPORT_PRIVATE_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean) },
  /** Where the receipt reader is. Null when this household does not use one. */
  get readerUrl() { return process.env.READER_URL?.replace(/\/+$/, '') || null },
  /** The header the reverse proxy puts the visitor's address in, such as cf-connecting-ip. */
  get ipHeader() { return process.env.CLIENT_IP_HEADER || 'x-forwarded-for' },
  get mail() {
    if (!process.env.SMTP_HOST) return null
    return {
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      user: process.env.SMTP_USER || '',
      password: process.env.SMTP_PASSWORD || '',
      from: process.env.MAIL_FROM || process.env.SMTP_USER || '',
    }
  },
}
