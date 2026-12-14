import { env } from '@/server/env'
import { answer, respond, whoIs } from '@/server/http'
import { isReaderReady } from '@/server/reader'

/** Whether this app can read receipt photos, and whether the reader is running right now. */
export const GET = (request: Request) =>
  respond(async () => {
    const actor = await whoIs(request)
    if (actor instanceof Response) return actor
    const url = env.readerUrl
    return answer({ isSetUp: url !== null, isReady: url !== null && (await isReaderReady(url)) })
  })
