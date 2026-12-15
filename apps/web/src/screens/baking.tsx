'use client'

import { shortDate } from '@planner/core/domain'
import { Plus } from 'lucide-react'
import { useRead } from '@/client/api'
import { Link } from '@/client/router'
import { Empty, Photo, Waiting } from '@/components/parts'
import { Button } from '@/components/ui'

export function BakingList() {
  const { data, error, refetch } = useRead('baking')
  if (!data) return <Waiting error={error} onRetry={refetch} />
  return (
    <>
      <ul className="two-up divide-y rounded-[14px] border bg-card px-3.5">
        {data.map((b) => (
          <li key={b.id} className="grid">
            <Link href={`/dinner?id=${b.id}`} className="flex min-h-19 items-center gap-3 py-2 text-inherit no-underline">
              <Photo id={b.photoId} alt="" className="size-15" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="font-medium">{b.name}</span>
                {b.bake?.bakedAt === null && <span className="text-sm text-muted-foreground">On the {shortDate(b.bake.shopOn)} trip</span>}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {data.length === 0 && <Empty>No baking yet.</Empty>}
      <Button look="outline" icon={Plus} href="/dinners/new?kind=baking">Add a baking recipe</Button>
    </>
  )
}
