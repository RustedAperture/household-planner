'use client'

import { Crop as CropIcon } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useRef, useState, type PointerEvent } from 'react'
import { cropPhoto } from '@/client/api'
import { MAX_ZOOM, moveCrop, startCrop, zoomCrop, zoomOf, type Crop, type PhotoSize } from '@/client/crop'
import { toast } from '@/client/toast'
import { Photo, PhotoButton } from './parts'
import { Button, cn, Sheet } from './ui'

/** The photo of a dinner, sauce or snack. A new one opens the crop right away. */
export function PhotoField({ photoId, onPhoto }: { photoId: string | null; onPhoto: (photoId: string) => void }) {
  const [isCropping, setIsCropping] = useState(false)
  return (
    <>
      {photoId && <Photo id={photoId} alt="" className="size-40 self-center" />}
      <div className={cn('grid gap-2.5', photoId && 'grid-cols-2')}>
        <PhotoButton kind="dinner" label={photoId ? 'Change photo' : 'Add a photo'} className="px-2" onPhoto={(id) => { onPhoto(id); setIsCropping(true) }} />
        {photoId && <Button look="outline" icon={CropIcon} className="px-2" onClick={() => setIsCropping(true)}>Crop photo</Button>}
      </div>
      <AnimatePresence>
      {isCropping && photoId && <CropSheet key="crop" photoId={photoId} onPhoto={onPhoto} onClose={() => setIsCropping(false)} />}
      </AnimatePresence>
    </>
  )
}

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }

function CropSheet({ photoId, onPhoto, onClose }: { photoId: string; onPhoto: (photoId: string) => void; onClose: () => void }) {
  const [view, setView] = useState<{ photo: PhotoSize; crop: Crop } | null>(null)
  const [isBusy, setIsBusy] = useState(false)
  const fingers = useRef(new Map<number, { x: number; y: number }>())
  const change = (next: (photo: PhotoSize, crop: Crop) => Crop) => setView((v) => v && { ...v, crop: next(v.photo, v.crop) })

  /** The middle of the fingers as a share of the frame, and how far apart they are. */
  const grip = (frame: DOMRect) => {
    const all = [...fingers.current.values()]
    const x = all.reduce((sum, f) => sum + f.x, 0) / all.length
    const y = all.reduce((sum, f) => sum + f.y, 0) / all.length
    return { x: (x - frame.left) / frame.width, y: (y - frame.top) / frame.height, spread: all.length > 1 ? Math.hypot(all[0]!.x - all[1]!.x, all[0]!.y - all[1]!.y) : 0 }
  }
  const drag = (e: PointerEvent<HTMLElement>) => {
    if (!fingers.current.has(e.pointerId)) return
    const frame = e.currentTarget.getBoundingClientRect()
    const before = grip(frame)
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const after = grip(frame)
    change((photo, crop) => {
      const zoomed = before.spread > 0 ? zoomCrop(photo, crop, (zoomOf(photo, crop) * after.spread) / before.spread, before) : crop
      return moveCrop(photo, zoomed, (before.x - after.x) * zoomed.size, (before.y - after.y) * zoomed.size)
    })
  }
  const lift = (e: PointerEvent<HTMLElement>) => void fingers.current.delete(e.pointerId)

  const shown = view && {
    width: `${(view.photo.width / view.crop.size) * 100}%`,
    left: `${(-view.crop.left / view.crop.size) * 100}%`,
    top: `${(-view.crop.top / view.crop.size) * 100}%`,
  }
  return (
    <Sheet title="Crop photo" sub="Drag to move it. Pinch or slide to zoom." isOpen onClose={onClose}>
      <div
        role="group"
        aria-label="Photo. The arrow keys move it"
        tabIndex={0}
        onPointerDown={(e) => {
          if (fingers.current.size === 2) return
          e.currentTarget.setPointerCapture(e.pointerId)
          fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
        }}
        onPointerMove={drag}
        onPointerUp={lift}
        onPointerCancel={lift}
        onKeyDown={(e) => {
          const arrow = ARROWS[e.key]
          if (!arrow) return
          e.preventDefault()
          change((photo, crop) => moveCrop(photo, crop, arrow[0] * crop.size * 0.05, arrow[1] * crop.size * 0.05))
        }}
        className="relative aspect-square w-full max-w-[calc(var(--visible)*0.5)] shrink-0 cursor-grab touch-none self-center overflow-hidden rounded-[14px] bg-photo select-none active:cursor-grabbing"
      >
        <img
          src={`/api/photos/${photoId}?original`}
          alt=""
          draggable={false}
          onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => setView({ photo: { width, height }, crop: startCrop({ width, height }) })}
          onError={() => { toast('That photo did not open. Try again.'); onClose() }}
          style={shown ?? undefined}
          className={cn('pointer-events-none absolute max-w-none', !shown && 'invisible')}
        />
      </div>
      <input
        type="range"
        aria-label="Zoom"
        min={1}
        max={MAX_ZOOM}
        step={0.01}
        disabled={!view}
        value={view ? zoomOf(view.photo, view.crop) : 1}
        onChange={(e) => { const zoom = Number(e.target.value); change((photo, crop) => zoomCrop(photo, crop, zoom)) }}
        className="h-11 w-full shrink-0 accent-link"
      />
      <Button disabled={!view || isBusy} onClick={async () => {
        setIsBusy(true)
        const cropped = await cropPhoto(photoId, view!.crop)
        setIsBusy(false)
        if (!cropped) return
        onPhoto(cropped)
        onClose()
      }}>{isBusy ? 'Saving photo…' : 'Use photo'}</Button>
    </Sheet>
  )
}
