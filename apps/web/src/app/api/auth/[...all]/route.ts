import { auth } from '@/server/auth'
import { readBody } from '@/server/body'
import { respond } from '@/server/http'

/** Far more than any sign-in or agent registration needs. */
const MOST_BYTES = 100_000

export const GET = (request: Request) => auth().handler(request)

export const POST = (request: Request) =>
  respond(async () => {
    const body = await readBody(request, MOST_BYTES)
    // Made from its parts, because Next.js passes a stand-in that "new Request" cannot copy.
    return auth().handler(new Request(request.url, { method: request.method, headers: request.headers, body: body.length > 0 ? body : null }))
  })
