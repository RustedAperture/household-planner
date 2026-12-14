import type { Actor } from '@planner/core'

/** A long receipt on a slow processor. Node waits no longer than this for the start of an answer. */
const READ_MS = 5 * 60_000
const HEALTH_MS = 3_000
/** About three times the longest receipt. Without a limit, a blurry photo can make the model repeat itself for ever. */
const MOST_TOKENS = 3500

/** False while it is off, and while it is still getting or loading its model. */
export async function isReaderReady(url: string): Promise<boolean> {
  try {
    return (await fetch(`${url}/health`, { signal: AbortSignal.timeout(HEALTH_MS) })).ok
  } catch {
    return false
  }
}

/** The text in a photo, one printed row on each line. Throws when there is no whole answer. */
export async function askReader(url: string, photo: Buffer): Promise<string> {
  const response = await fetch(`${url}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(READ_MS),
    body: JSON.stringify({
      temperature: 0,
      max_tokens: MOST_TOKENS,
      messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${photo.toString('base64')}` } }, { type: 'text', text: 'OCR:' }] }],
    }),
  })
  if (!response.ok) throw new Error(`The reader answered with ${response.status}.`)
  const { choices } = (await response.json()) as { choices?: { finish_reason?: string; message?: { content?: unknown } }[] }
  const text = choices?.[0]?.message?.content
  if (choices?.[0]?.finish_reason === 'length') throw new Error('The reader did not come to an end.')
  if (typeof text !== 'string') throw new Error('The reader answered without any text.')
  return text
}

export interface ReadingParts {
  next(): { readingId: string; actor: Actor } | null
  isReady(): Promise<boolean>
  open(actor: Actor, readingId: string): Promise<Buffer>
  ask(photo: Buffer): Promise<string>
  /** Saves the text, or a failed try when it is null. False when it could not be saved. */
  finish(actor: Actor, readingId: string, text: string | null): boolean
}

/** One turn of the loop: reads the oldest photo that waits, if the reader is there. */
export async function readNext({ next, isReady, open, ask, finish }: ReadingParts): Promise<'read' | 'failed' | 'off' | 'nothing'> {
  const waiting = next()
  if (!waiting) return 'nothing'
  if (!(await isReady())) return 'off'
  const { actor, readingId } = waiting
  let text: string
  try {
    text = await ask(await open(actor, readingId))
  } catch (error) {
    // Only what went wrong. What was read can hold card numbers.
    console.error('A receipt photo could not be read:', (error as Error).message)
    finish(actor, readingId, null)
    return 'failed'
  }
  if (finish(actor, readingId, text)) return 'read'
  finish(actor, readingId, null)
  return 'failed'
}
