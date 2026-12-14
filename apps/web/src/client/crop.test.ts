import { describe, expect, it } from 'vitest'
import { moveCrop, startCrop, zoomCrop, zoomOf } from './crop'

const photo = { width: 1200, height: 800 }

describe('cropping a photo', () => {
  it('starts with the biggest square in the middle', () => expect(startCrop(photo)).toEqual({ left: 200, top: 0, size: 800 }))

  it.each([
    [50, 0, { left: 250, top: 0 }],
    [9999, 9999, { left: 400, top: 0 }],
    [-9999, -9999, { left: 0, top: 0 }],
  ])('moved by %d and %d it stays on the photo', (right, down, at) => expect(moveCrop(photo, startCrop(photo), right, down)).toEqual({ ...at, size: 800 }))

  it('keeps what is under the fingers in place while zooming', () => {
    const before = startCrop(photo)
    const after = zoomCrop(photo, before, 2, { x: 0.25, y: 0.75 })
    expect(after).toEqual({ left: 300, top: 300, size: 400 })
    expect([after.left + 0.25 * after.size, after.top + 0.75 * after.size]).toEqual([before.left + 0.25 * before.size, before.top + 0.75 * before.size])
  })

  it.each([[0.2, 1], [9, 4]])('limits a zoom of %d to %d', (asked, zoom) => expect(zoomOf(photo, zoomCrop(photo, startCrop(photo), asked))).toBe(zoom))

  it('comes back onto the photo when zooming out at its edge', () => {
    const corner = moveCrop(photo, zoomCrop(photo, startCrop(photo), 4), 9999, 9999)
    expect(zoomCrop(photo, corner, 1)).toEqual({ left: 400, top: 0, size: 800 })
  })
})
