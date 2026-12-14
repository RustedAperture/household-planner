'use client'

import type { QueryResult } from '@planner/core'
import { formatMoney } from '@planner/core/domain'
import { X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { undo, useChange } from '@/client/api'
import { addPhotos, removeWaitingPhoto, useWaitingPhotos } from '@/client/receipt-photos'
import { toast } from '@/client/toast'
import { Photo, PickButton } from '@/components/parts'
import { Button, IconButton, Row, Rows, Words } from '@/components/ui'

type Reading = QueryResult<'receipts'>['readings'][number]

const PICTURE = 'h-13 w-10 rounded-lg'

/** Receipt photos on their way to becoming receipts: first the ones the server has, then the ones still on this phone. */
export function useReadingRows(readings: readonly Reading[], isReaderReady: boolean): ReactNode[] {
  const { photos, hasSignal } = useWaitingPhotos()
  const onServer = new Set(readings.map((r) => r.id))
  return [
    ...readings.map((r) => <ReadingRow key={r.id} reading={r} isReaderReady={isReaderReady} />),
    ...photos.filter((p) => !onServer.has(p.id)).map((p) => (
      <PhotoRow key={p.id} title={hasSignal ? 'Sending…' : 'Waiting for signal'} picture={<SavedPicture photo={p.photo} />} onRemove={() => void removeWaitingPhoto(p.id)} />
    )),
  ]
}

export const ReadingRows = ({ rows }: { rows: ReactNode[] }) => rows.length > 0 && <Rows>{rows}</Rows>

const listed = (words: readonly string[]) => [words.slice(0, -1).join(', '), words.at(-1)].filter(Boolean).join(' and ')

function ReadingRow({ reading: { id, status, store, totalCents, missing }, isReaderReady }: { reading: Reading; isReaderReady: boolean }) {
  const remove = useChange('removeReading')
  const isUnreadable = status === 'unreadable'
  return (
    <PhotoRow
      title={isUnreadable ? 'Couldn’t read this photo' : isReaderReady ? 'Reading…' : 'Waiting to be read'}
      link={status === 'incomplete' && (
        <Row href={`/receipt/edit?reading=${id}`} className="min-w-0 flex-1">
          <Words title={store || 'Receipt'} sub={<Problem>Needs its {listed(missing)}</Problem>} />
          {totalCents !== null && <span className="money font-medium">{formatMoney(totalCents)}</span>}
        </Row>
      )}
      picture={<Photo id={id} alt="" className={PICTURE} />}
      onRemove={async () => {
        const done = await remove.run({ readingId: id })
        if (done) toast('Photo removed', { label: 'Undo', run: () => void undo(done.id) })
      }}
    >
      {isUnreadable && (
        <div className="flex gap-2.5 pb-3">
          <PickButton look="outline" size="small" className="flex-1" isBusy={remove.isBusy} onFiles={async (files) => {
            if (await addPhotos(files)) await remove.run({ readingId: id })
          }}>Take it again</PickButton>
          <Button look="outline" size="small" className="flex-1" href={`/receipt/edit?reading=${id}`}>Type it in</Button>
        </div>
      )}
    </PhotoRow>
  )
}

/** What is wrong with a receipt, in place of what is in it. */
export const Problem = ({ children }: { children: ReactNode }) => <span className="font-medium text-warning-foreground">{children}</span>

const PhotoRow = ({ title, link, picture, onRemove, children }: { title: string; /** In place of the title. */ link?: ReactNode; picture: ReactNode; onRemove: () => void; children?: ReactNode }) => (
  <div>
    <div className="flex min-h-18 items-center gap-3">
      {picture}
      {link || <Words title={title} />}
      <IconButton icon={X} label="Remove photo" className="-mr-2.5 text-muted-foreground" onClick={onRemove} />
    </div>
    {children}
  </div>
)

/** A photo that is only on this phone. */
function SavedPicture({ photo }: { photo: Blob }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const made = URL.createObjectURL(photo)
    setUrl(made)
    return () => URL.revokeObjectURL(made)
  }, [photo])
  return <img src={url} alt="" className={`shrink-0 bg-photo object-cover ${PICTURE}`} />
}
