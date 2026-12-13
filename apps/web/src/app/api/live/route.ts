import { actorFor } from '@planner/core'
import { eq, schema } from '@planner/database'
import { db } from '@/server/db'
import { respond, whoIs } from '@/server/http'
import { listen } from '@/server/live'

/** Proxies close a quiet connection after a minute or so. */
const PING_MS = 25_000

export const GET = (request: Request) =>
  respond(async () => {
    const actor = await whoIs(request)
    if (actor instanceof Response) return actor
    const revNow = () => db().select({ rev: schema.household.rev }).from(schema.household).where(eq(schema.household.id, actor.householdId)).get()!.rev
    const isStillIn = () => actorFor(db(), actor.userId)?.memberId === actor.memberId && db().select({ id: schema.session.id }).from(schema.session).where(eq(schema.session.id, actor.sessionId)).get() !== undefined

    let stop = () => {}
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const write = (text: string) => controller.enqueue(new TextEncoder().encode(text))
        const tell = (rev: number) => {
          if (isStillIn()) return write(`data: ${rev}\n\n`)
          stop()
          controller.close()
        }
        const stopListening = listen(actor.householdId, tell)
        const ping = setInterval(() => write(': still here\n\n'), PING_MS)
        stop = () => {
          stopListening()
          clearInterval(ping)
        }
        write(`retry: 2000\ndata: ${revNow()}\n\n`)
      },
      cancel: () => stop(),
    })
    request.signal.addEventListener('abort', () => stop())
    return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' } })
  })
