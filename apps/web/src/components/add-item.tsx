'use client'

import { Plus } from 'lucide-react'
import { useState } from 'react'
import type { ShoppingStore } from '@/client/shopping-store'
import { toast } from '@/client/toast'
import { Button, cn } from './ui'

export function AddItem({ store, className }: { store: ShoppingStore; className?: string }) {
  const [name, setName] = useState('')
  return (
    <form
      className={cn('flex gap-2', className)}
      onSubmit={async (event) => {
        event.preventDefault()
        const typed = name.trim()
        if (!typed) return
        setName('')
        const itemId = await store.add({ name: typed, storeId: null })
        // It may belong to a department that is not on screen now.
        const department = store.getState().view?.items.find((i) => i.id === itemId)?.department
        if (department) toast(`${typed} added to ${department}`)
      }}
    >
      <input aria-label="Add an item" placeholder="Add an item" value={name} onChange={(e) => setName(e.target.value)} enterKeyHint="done" autoComplete="off" maxLength={120} className="h-12 min-w-0 flex-1 rounded-[10px] border border-input bg-card px-3.5 text-base" />
      <Button type="submit" size="icon" icon={Plus} aria-label="Add item" />
    </form>
  )
}
