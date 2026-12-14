import { answer, isFromApp, notFromApp, readJson, respond, whoIs } from '@/server/http'
import { cropPhoto, openPhoto } from '@/server/photos'

export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  respond(async () => {
    const actor = await whoIs(request)
    if (actor instanceof Response) return actor
    const { searchParams } = new URL(request.url)
    const size = searchParams.has('small') ? 'small' : searchParams.has('original') ? 'original' : 'full'
    const { kind, data } = await openPhoto(actor, (await params).id, size)
    // The app cannot empty the browser's own cache, so a receipt is never put there. A removed person's phone must not keep it.
    const caching = kind === 'receipt' ? 'no-store' : 'private, max-age=31536000, immutable'
    return new Response(new Uint8Array(data), { headers: { 'content-type': 'image/jpeg', 'cache-control': caching, 'x-content-type-options': 'nosniff' } })
  })

/** Cuts a square out of a photo. */
export const POST = (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  respond(async () => {
    if (!isFromApp(request)) return notFromApp()
    const actor = await whoIs(request)
    if (actor instanceof Response) return actor
    return answer({ photoId: await cropPhoto(actor, (await params).id, await readJson(request)) })
  })
