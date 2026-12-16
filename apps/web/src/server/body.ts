import { RuleError } from '@planner/core'

/** Stops at the limit, so nobody can fill the server's memory. The size a request says it has can be wrong. */
export async function readBody(request: { body: AsyncIterable<Uint8Array> | null }, mostBytes: number): Promise<Buffer<ArrayBuffer>> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of request.body ?? []) {
    size += part.length
    if (size > mostBytes) throw new RuleError('too-big', 'That is too big to save.')
    parts.push(part)
  }
  return Buffer.concat(parts)
}
