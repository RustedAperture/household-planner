import { expect, it } from 'vitest'
import { readBody } from './body'

/** A request that keeps sending, and counts what was taken from it. */
function endless(parts: number) {
  let sent = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent === parts) return controller.close()
      sent += 1
      controller.enqueue(new Uint8Array(1000))
    },
  })
  return { request: new Request('http://localhost', { method: 'POST', body, duplex: 'half' } as RequestInit), sent: () => sent }
}

it('reads a body of exactly the most allowed', async () => {
  expect(await readBody(endless(3).request, 3000)).toHaveLength(3000)
})

it('stops taking a body in once it is too big', async () => {
  const { request, sent } = endless(1000)
  await expect(readBody(request, 3000)).rejects.toMatchObject({ code: 'too-big' })
  expect(sent()).toBeLessThan(10)
})

it('reads a request with no body as empty', async () => {
  expect(await readBody(new Request('http://localhost', { method: 'POST' }), 3000)).toHaveLength(0)
})
