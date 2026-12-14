import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { schema, type Database } from '@planner/database'
import { and, eq } from 'drizzle-orm'
import heic from 'heic-decode'
import sharp, { type Sharp } from 'sharp'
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
  if (!isUuid(id)) throw new RuleError('bad-id', 'A photo needs a unique id.')
  // The file is named by this id alone, so one household must not be able to write over another's.
  const same = db.select({ householdId: schema.photo.householdId }).from(schema.photo).where(eq(schema.photo.id, id)).get()
  if (same && same.householdId !== actor.householdId) throw new RuleError('bad-id', 'A photo needs a unique id.')
  if (same) return id
  if (data.length > MAX_PHOTO_BYTES) throw new RuleError('too-big', 'That photo is over 20 MB.')

  const [full, small] = await readPhoto(data).then((read) => Promise.all([
    read().resize(2400, 3600, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer({ resolveWithObject: true }),
    read().resize(900, 900, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer(),
  ])).catch(() => {
    throw new RuleError('bad-photo', 'That file is not a photo this app can read. Use a JPEG, PNG or HEIC.')
  })

  await mkdir(path.join(dataDir, 'photos'), { recursive: true })
  await Promise.all([save(fileOf(dataDir, id, 'full'), full.data), save(fileOf(dataDir, id, 'small'), small)])
  db.insert(schema.photo).values({ householdId: actor.householdId, id, kind, bytes: full.data.length, width: full.info.width, height: full.info.height, createdBy: actor.userId, createdAt: Date.now() }).onConflictDoNothing().run()
  return id
}

export const isPhotoSaved = (db: Database, actor: Actor, id: string) => find(db, actor.householdId, id) !== undefined

export async function openPhoto(db: Database, dataDir: string, actor: Actor, id: string, size: 'full' | 'small') {
  const photo = isUuid(id) ? find(db, actor.householdId, id) : undefined
  if (!photo) throw new RuleError('not-found', 'That photo is no longer here.')
  return { kind: photo.kind, data: await readFile(fileOf(dataDir, id, size)) }
}
