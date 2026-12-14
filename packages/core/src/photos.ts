import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { schema, type Database } from '@planner/database'
import { and, eq } from 'drizzle-orm'
import heic from 'heic-decode'
import sharp, { type Sharp } from 'sharp'
import { z } from 'zod'
import { isDay } from './domain'
import { RuleError, type Actor } from './services/change'

export const MAX_PHOTO_BYTES = 20 * 1024 * 1024
const MAX_PIXELS = 80_000_000
const isUuid = (id: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
const fileOf = (dataDir: string, id: string, size: 'full' | 'small') => path.join(dataDir, 'photos', `${id}${size === 'small' ? '-small' : ''}.jpg`)

const find = (db: Database, householdId: string, id: string) => db.select().from(schema.photo).where(and(eq(schema.photo.householdId, householdId), eq(schema.photo.id, id))).get()

async function save(file: string, data: Buffer) {
  // Written under another name first, so a power cut cannot leave half a photo in place.
  const part = `${file}.${randomUUID()}.part`
  await writeFile(part, data)
  await rename(part, file)
}

const isHeic = (data: Buffer) => /^ftyp(hei[cxms]|hev[cxms]|mif1|msf1)/.test(data.toString('latin1', 4, 12))

/** sharp cannot read an iPhone's own photo format, because its ready-made build leaves the patented part out. */
async function readPhoto(data: Buffer): Promise<() => Sharp> {
  if (!isHeic(data)) return () => sharp(data, { limitInputPixels: MAX_PIXELS }).rotate()
  const images = await heic.all({ buffer: data })
  try {
    const [first] = images
    if (!first || first.width * first.height > MAX_PIXELS) throw new Error('This photo is empty or too large.')
    // The decoder has already turned it the right way up.
    const { width, height, data: pixels } = await first.decode()
    return () => sharp(pixels, { raw: { width, height, channels: 4 } })
  } finally {
    images.dispose()
  }
}

/** Photos are drawn again as plain JPEGs. That removes the place and device a phone adds, and anything hidden in the file. */
export async function savePhoto(db: Database, dataDir: string, actor: Actor, id: string, kind: 'receipt' | 'dinner', data: Buffer): Promise<string> {
  if (isTaken(db, actor, id)) return id
  if (data.length > MAX_PHOTO_BYTES) throw new RuleError('too-big', 'That photo is over 20 MB.')
  return store(db, dataDir, actor, { id, kind, originalId: null, takenOn: dayTaken(data) }, () => readPhoto(data))
}

/**
 * The day in the photo's own details, which drawing it again removes. Phones write it as plain text,
 * also in HEIC, next to the later times of edits. So the earliest one is when it was taken.
 */
function dayTaken(data: Buffer): string | null {
  const days = [...data.toString('latin1').matchAll(/(20\d\d):(\d\d):(\d\d) \d\d:\d\d:\d\d/g)].map(([, y, m, d]) => `${y}-${m}-${d}`)
  return days.filter(isDay).sort()[0] ?? null
}

const cropInput = z.object({ id: z.string(), left: z.number().min(0), top: z.number().min(0), size: z.number().min(1) })

/** Cuts a square out of a dinner's photo, as a photo of its own. Always out of the whole one, however often it was cropped. */
export async function cropPhoto(db: Database, dataDir: string, actor: Actor, photoId: string, input: unknown): Promise<string> {
  const crop = cropInput.safeParse(input)
  if (!crop.success) throw new RuleError('bad-input', 'That crop is not valid.')
  const { id } = crop.data
  if (isTaken(db, actor, id)) return id
  const original = originalOf(db, actor, photoId)
  if (original.kind !== 'dinner') throw new RuleError('bad-input', 'Only the photo of a dinner can be cropped.')
  // Rounded down, so the square never reaches past the edge.
  const [left, top, size] = [crop.data.left, crop.data.top, crop.data.size].map(Math.floor) as [number, number, number]
  if (left + size > original.width || top + size > original.height) throw new RuleError('bad-input', 'That crop is not valid.')
  const data = await readFile(fileOf(dataDir, original.id, 'full'))
  return store(db, dataDir, actor, { id, kind: 'dinner', originalId: original.id, takenOn: null }, async () => () => sharp(data).extract({ left, top, width: size, height: size }))
}

/** Whether this household already saved it, as when a phone sends it again after a lost answer. */
function isTaken(db: Database, actor: Actor, id: string): boolean {
  if (!isUuid(id)) throw new RuleError('bad-id', 'A photo needs a unique id.')
  // The file is named by this id alone, so one household must not be able to write over another's.
  const same = db.select({ householdId: schema.photo.householdId }).from(schema.photo).where(eq(schema.photo.id, id)).get()
  if (same && same.householdId !== actor.householdId) throw new RuleError('bad-id', 'A photo needs a unique id.')
  return same !== undefined
}

async function store(db: Database, dataDir: string, actor: Actor, details: Pick<typeof schema.photo.$inferSelect, 'id' | 'kind' | 'originalId' | 'takenOn'>, open: () => Promise<() => Sharp>): Promise<string> {
  const { id } = details
  const [full, small] = await open().then((read) => Promise.all([
    read().resize(2400, 3600, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer({ resolveWithObject: true }),
    read().resize(900, 900, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer(),
  ])).catch(() => {
    throw new RuleError('bad-photo', 'That file is not a photo this app can read. Use a JPEG, PNG or HEIC.')
  })

  await mkdir(path.join(dataDir, 'photos'), { recursive: true })
  await Promise.all([save(fileOf(dataDir, id, 'full'), full.data), save(fileOf(dataDir, id, 'small'), small)])
  db.insert(schema.photo).values({ householdId: actor.householdId, ...details, bytes: full.data.length, width: full.info.width, height: full.info.height, createdBy: actor.userId, createdAt: Date.now() }).onConflictDoNothing().run()
  return id
}

export const isPhotoSaved = (db: Database, actor: Actor, id: string) => find(db, actor.householdId, id) !== undefined

function needPhoto(db: Database, actor: Actor, id: string) {
  const photo = isUuid(id) ? find(db, actor.householdId, id) : undefined
  if (!photo) throw new RuleError('not-found', 'That photo is no longer here.')
  return photo
}

/** The whole photo that this one was cut from, or itself. */
function originalOf(db: Database, actor: Actor, id: string) {
  const photo = needPhoto(db, actor, id)
  return photo.originalId ? needPhoto(db, actor, photo.originalId) : photo
}

/** `original` is the whole photo, before it was cropped. */
export type PhotoVersion = 'full' | 'small' | 'original'

export async function openPhoto(db: Database, dataDir: string, actor: Actor, id: string, version: PhotoVersion) {
  const photo = version === 'original' ? originalOf(db, actor, id) : needPhoto(db, actor, id)
  return { kind: photo.kind, data: await readFile(fileOf(dataDir, photo.id, version === 'small' ? 'small' : 'full')) }
}
