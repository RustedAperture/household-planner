import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterAll, describe, expect, it } from 'vitest'
import { cropPhoto, openPhoto, savePhoto } from './photos'
import { testHousehold } from './services/household.testing'

const dataDir = mkdtempSync(path.join(tmpdir(), 'planner-photos-'))
afterAll(() => rmSync(dataDir, { recursive: true }))

async function saved(kind: 'receipt' | 'dinner') {
  const { db, alex } = testHousehold()
  const data = await sharp({ create: { width: 60, height: 40, channels: 3, background: 'red' } }).png().toBuffer()
  const photoId = await savePhoto(db, dataDir, alex, randomUUID(), kind, data)
  const crop = (id: string, input: object) => cropPhoto(db, dataDir, alex, id, { id: randomUUID(), ...input })
  const sizeOf = async (id: string, version: 'full' | 'original') => {
    const { width, height } = await sharp((await openPhoto(db, dataDir, alex, id, version)).data).metadata()
    return [width, height]
  }
  return { photoId, crop, sizeOf }
}

describe('cropping a photo', () => {
  it('always cuts from the whole photo, so a second crop can be bigger', async () => {
    const { photoId, crop, sizeOf } = await saved('dinner')
    const first = await crop(photoId, { left: 10, top: 5, size: 20 })
    const second = await crop(first, { left: 20.9, top: 0, size: 39.1 })
    expect(await Promise.all([sizeOf(first, 'full'), sizeOf(second, 'full'), sizeOf(second, 'original')])).toEqual([[20, 20], [39, 39], [60, 40]])
  })

  it.each([
    ['past the edge', 'dinner', { left: 30, top: 0, size: 40 }],
    ['before the edge', 'dinner', { left: -1, top: 0, size: 10 }],
    ['of a receipt', 'receipt', { left: 0, top: 0, size: 40 }],
  ] as const)('refuses one %s', async (_, kind, input) => {
    const { photoId, crop } = await saved(kind)
    await expect(crop(photoId, input)).rejects.toMatchObject({ code: 'bad-input' })
  })
})
