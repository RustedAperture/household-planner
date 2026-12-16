import { readBody } from '@/server/body'
import { answer, isFromApp, notFromApp, problem, respond, whoIs } from '@/server/http'
import { MAX_PHOTO_BYTES, savePhoto } from '@/server/photos'

export const POST = (request: Request) =>
  respond(async () => {
    if (!isFromApp(request)) return notFromApp()
    const actor = await whoIs(request)
    if (actor instanceof Response) return actor
    if (Number(request.headers.get('content-length')) > MAX_PHOTO_BYTES) return problem(413, 'too-big', 'That photo is over 20 MB.')
    const { searchParams } = new URL(request.url)
    const kind = searchParams.get('kind') === 'receipt' ? 'receipt' : 'dinner'
    return answer({ photoId: await savePhoto(actor, searchParams.get('id') ?? '', kind, await readBody(request, MAX_PHOTO_BYTES)) })
  })
