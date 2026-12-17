import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { WebPushError } from 'web-push'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { pushKeys, pushTo } from './push'

const sent = vi.hoisted(() => ({ calls: [] as unknown[][], outcome: async (): Promise<unknown> => ({ statusCode: 201 }) }))
vi.mock('web-push', async (importOriginal) => ({
  ...(await importOriginal<typeof import('web-push')>()),
  sendNotification: (...args: unknown[]) => {
    sent.calls.push(args)
    return sent.outcome()
  },
}))

const dataDir = mkdtempSync(path.join(tmpdir(), 'push-'))
process.env.DATA_DIR = dataDir
process.env.APP_URL = 'https://planner.example.test'
const phone = { id: 'p1', endpoint: 'https://push.example.test/abc', p256dh: 'key', auth: 'secret' }

afterAll(() => rmSync(dataDir, { recursive: true, force: true }))

describe('push keys', () => {
  it('are made once, private to the owner, and reused', () => {
    const first = pushKeys(dataDir)
    expect(statSync(path.join(dataDir, 'push-keys.json')).mode & 0o777).toBe(0o600)
    expect(pushKeys(dataDir)).toEqual(first)
  })
})

describe('pushing to a phone', () => {
  beforeEach(() => {
    sent.calls = []
  })

  it('sends with a short life and high urgency', async () => {
    sent.outcome = async () => ({ statusCode: 201 })
    expect(await pushTo(phone, 'hello')).toBe('sent')
    expect(sent.calls).toEqual([[
      { endpoint: phone.endpoint, keys: { p256dh: 'key', auth: 'secret' } },
      'hello',
      expect.objectContaining({ TTL: 3600, timeout: 10_000, urgency: 'high', vapidDetails: expect.objectContaining({ subject: 'https://planner.example.test' }) }),
    ]])
  })

  it.each([
    ['gone', () => new WebPushError('x', 410, {}, '', phone.endpoint)],
    ['gone', () => new WebPushError('x', 404, {}, '', phone.endpoint)],
    ['failed', () => new WebPushError('x', 500, {}, '', phone.endpoint)],
    ['failed', () => new Error('socket hang up')],
  ])('answers %s', async (result, makeError) => {
    const error = makeError()
    sent.outcome = () => Promise.reject(error)
    expect(await pushTo(phone, 'hello')).toBe(result)
  })
})
