import { respond, whoIs } from '@/server/http'
import { openPhoto } from '@/server/photos'

export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) =>
  respond(async () => {
    const actor = await whoIs(request)
    if (actor instanceof Response) return actor
    const size = new URL(request.url).searchParams.has('small') ? 'small' : 'full'
    const photo = await openPhoto(actor, (await params).id, size)
    return new Response(new Uint8Array(photo), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' } })
  })
