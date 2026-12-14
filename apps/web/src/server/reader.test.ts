import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { askReader, isReaderReady, readNext } from './reader'

let server: Server | undefined
afterEach(() => void server?.close())

/** A stand-in for llama.cpp that keeps what it was asked. */
async function reader(answer: unknown, status = 200) {
  const asked: { path: string; body: any }[] = []
  server = createServer(async (request, response) => {
    const parts: Buffer[] = []
    for await (const part of request) parts.push(part as Buffer)
    asked.push({ path: request.url!, body: parts.length ? JSON.parse(Buffer.concat(parts).toString()) : null })
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(answer))
  })
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked }
}
const said = (content: string | null, finish_reason = 'stop') => ({ choices: [{ finish_reason, message: { content } }] })

describe('asking the reader', () => {
  it('sends the photo as it is, the prompt, and no room for invention', async () => {
    const { url, asked } = await reader(said('JAM 4.00'))
    expect(await askReader(url, Buffer.from('a photo'))).toBe('JAM 4.00')
    expect(asked).toMatchObject([{
      path: '/v1/chat/completions',
      body: { temperature: 0, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${Buffer.from('a photo').toString('base64')}` } }, { type: 'text', text: 'OCR:' }] }] },
    }])
  })

  it.each([
    ['is broken', { error: 'no' }, 500],
    ['never came to an end', said('JAM JAM JAM JAM', 'length'), 200],
    ['is empty of text', said(null), 200],
  ])('takes no answer that %s', async (_, answer, status) => {
    const { url } = await reader(answer, status)
    await expect(askReader(url, Buffer.from('a photo'))).rejects.toThrow()
  })

  it.each([
    ['up', 200, true],
    ['still loading its model', 503, false],
  ])('knows when it is %s', async (_, status, expected) => {
    const { url } = await reader({}, status)
    expect(await isReaderReady(url)).toBe(expected)
  })

  it('knows when it is off', async () => {
    const { url } = await reader({})
    await new Promise((resolve) => server!.close(resolve))
    expect(await isReaderReady(url)).toBe(false)
  })
})

describe('one turn of reading', () => {
  const actor = { householdId: 'h', userId: 'u', memberId: 'm' }
  const parts = (more: object = {}) => ({
    next: () => ({ readingId: 'r', actor }),
    isReady: vi.fn(async () => true),
    open: vi.fn(async () => Buffer.from('a photo')),
    ask: vi.fn(async () => 'JAM 4.00'),
    finish: vi.fn(() => true),
    ...more,
  })

  it('saves what was read', async () => {
    const turn = parts()
    expect(await readNext(turn)).toBe('read')
    expect(turn.finish.mock.calls).toEqual([[actor, 'r', 'JAM 4.00']])
  })

  it('leaves the reader alone when no photo waits', async () => {
    const turn = parts({ next: () => null })
    expect(await readNext(turn)).toBe('nothing')
    expect(turn.isReady).not.toHaveBeenCalled()
  })

  it('does not count the reader being off as a try', async () => {
    const turn = parts({ isReady: async () => false })
    expect(await readNext(turn)).toBe('off')
    expect(turn.finish).not.toHaveBeenCalled()
  })

  it.each([
    ['the reader gives no answer', { ask: async () => { throw new Error('no') } }, [[actor, 'r', null]]],
    ['the photo cannot be opened', { open: async () => { throw new Error('no') } }, [[actor, 'r', null]]],
    ['what was read cannot be saved', { finish: vi.fn((_: unknown, __: unknown, text: string | null) => text === null) }, [[actor, 'r', 'JAM 4.00'], [actor, 'r', null]]],
  ])('counts a try when %s', async (_, more, finished) => {
    const turn = parts(more)
    expect(await readNext(turn)).toBe('failed')
    expect(turn.finish.mock.calls).toEqual(finished)
  })
})
