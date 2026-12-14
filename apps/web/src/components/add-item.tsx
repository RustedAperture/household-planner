'use client'

import { foodKey, shownDepartment } from '@planner/core/domain'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import type { ShoppingStore } from '@/client/shopping-store'
import { toast } from '@/client/toast'
import { Button, cn } from './ui'

export function AddItem({ store, isForNextList, className }: { store: ShoppingStore; isForNextList?: boolean; className?: string }) {
  const [name, setName] = useState('')
  return (
    <form
      className={cn('flex gap-2', className)}
      onSubmit={async (event) => {
        event.preventDefault()
        const typed = name.trim()
        if (!typed) return
        if (!foodKey(typed)) return void toast('Write the name with letters.')
        setName('')
        const itemId = await store.add({ name: typed, storeId: null, isForNextList })
        // The server knows where this food was put last time, but the message should not come long after the item.
        if (store.getState().connection === 'online') await Promise.race([store.sync(), new Promise((done) => setTimeout(done, 2_000))])
        const { view } = store.getState()
        const item = view?.items.find((i) => i.id === itemId)
        toast(item ? `${typed} added to ${shownDepartment(item.department, view!.departments)}` : `${typed} added`)
      }}
    >
      <input aria-label="Add an item" placeholder="Add an item" value={name} onChange={(e) => setName(e.target.value)} enterKeyHint="done" autoComplete="off" maxLength={120} className="h-12 min-w-0 flex-1 rounded-[10px] border border-input bg-card px-3.5 text-base" />
      <Button type="submit" size="icon" icon={Plus} aria-label="Add item" />
    </form>
  )
}
