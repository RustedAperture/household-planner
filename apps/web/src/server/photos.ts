import type { Actor } from '@planner/core'
import * as photos from '@planner/core/photos'
import { db } from './db'
import { env } from './env'

export { MAX_PHOTO_BYTES } from '@planner/core/photos'

export const savePhoto = (actor: Actor, id: string, kind: 'receipt' | 'dinner', data: Buffer) => photos.savePhoto(db(), env.dataDir, actor, id, kind, data)
export const openPhoto = (actor: Actor, id: string, size: photos.PhotoVersion) => photos.openPhoto(db(), env.dataDir, actor, id, size)
export const cropPhoto = (actor: Actor, id: string, input: unknown) => photos.cropPhoto(db(), env.dataDir, actor, id, input)
export const isPhotoSaved = (actor: Actor, id: string) => photos.isPhotoSaved(db(), actor, id)
