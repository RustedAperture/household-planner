export interface PhotoSize {
  width: number
  height: number
}

/** A square cut out of a photo, in the photo's own pixels. */
export interface Crop {
  left: number
  top: number
  size: number
}

export const MAX_ZOOM = 4

const between = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value))
const shortSide = (photo: PhotoSize) => Math.min(photo.width, photo.height)
const inside = (photo: PhotoSize, { left, top, size }: Crop): Crop => ({ size, left: between(left, 0, photo.width - size), top: between(top, 0, photo.height - size) })

export const zoomOf = (photo: PhotoSize, crop: Crop) => shortSide(photo) / crop.size

/** The biggest square, from the middle. */
export const startCrop = (photo: PhotoSize): Crop => ({ size: shortSide(photo), left: (photo.width - shortSide(photo)) / 2, top: (photo.height - shortSide(photo)) / 2 })

export const moveCrop = (photo: PhotoSize, crop: Crop, right: number, down: number): Crop => inside(photo, { ...crop, left: crop.left + right, top: crop.top + down })

/** `at` is the point that stays where it is, as a share of the frame. */
export function zoomCrop(photo: PhotoSize, crop: Crop, zoom: number, at = { x: 0.5, y: 0.5 }): Crop {
  const size = shortSide(photo) / between(zoom, 1, MAX_ZOOM)
  return inside(photo, { size, left: crop.left + (crop.size - size) * at.x, top: crop.top + (crop.size - size) * at.y })
}
