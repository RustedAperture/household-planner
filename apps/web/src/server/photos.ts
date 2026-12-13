import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { RuleError, type Actor } from '@planner/core'
import { and, eq, schema } from '@planner/database'
import sharp from 'sharp'
import { db } from './db'
import { env } from './env'

export const MAX_PHOTO_BYTES = 20 * 1024 * 1024
const isUuid = (id: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
const fileOf = (id: string, size: 'full' | 'small') => path.join(env.dataDir, 'photos', `${id}${size === 'small' ? '-small' : ''}.jpg`)

const find = (householdId: string, id: string) => db().select().from(schema.photo).where(and(eq(schema.photo.householdId, householdId), eq(schema.photo.id, id))).get()

async function save(file: string, data: Buffer) {
  // Written under another name first, so a power cut cannot leave half a photo in place.
  await writeFile(`${file}.part`, data)
  await rename(`${file}.part`, file)
}

/** Photos are drawn again as plain JPEGs. That removes the place and device a phone adds, and anything hidden in the file. */
export async function savePhoto(actor: Actor, id: string, kind: 'receipt' | 'dinner', data: Buffer): Promise<string> {
  if (!isUuid(id)) throw new RuleError('bad-id', 'A photo needs a unique id.')
  if (find(actor.householdId, id)) return id
  if (data.length > MAX_PHOTO_BYTES) throw new RuleError('too-big', 'That photo is over 20 MB.')

  const read = () => sharp(data, { limitInputPixels: 80_000_000 }).rotate()
  const [full, small] = await Promise.all([
    read().resize(2400, 3600, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer({ resolveWithObject: true }),
    read().resize(900, 900, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer(),
  ]).catch(() => {
    throw new RuleError('bad-photo', 'That file is not a photo this app can read. Use a JPEG or PNG.')
  })

  await mkdir(path.join(env.dataDir, 'photos'), { recursive: true })
  await Promise.all([save(fileOf(id, 'full'), full.data), save(fileOf(id, 'small'), small)])
  db().insert(schema.photo).values({ householdId: actor.householdId, id, kind, bytes: full.data.length, width: full.info.width, height: full.info.height, createdBy: actor.userId, createdAt: Date.now() }).run()
  return id
}

export async function openPhoto(actor: Actor, id: string, size: 'full' | 'small'): Promise<Buffer> {
  if (!isUuid(id) || !find(actor.householdId, id)) throw new RuleError('not-found', 'That photo is no longer here.')
  return readFile(fileOf(id, size))
}
