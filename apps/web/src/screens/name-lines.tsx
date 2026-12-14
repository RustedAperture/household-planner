'use client'

import { formatMoney } from '@planner/core/domain'
import { useState } from 'react'
import { useChange } from '@/client/api'
import { Button, Card, Field, Input, Section } from '@/components/ui'
import type { ReceiptData } from './receipts'

/** The items that only have what the receipt printed. All of them can be named at once, and none has to be. */
export function NameLines({ receiptId, lines, foods }: { receiptId: string; lines: ReceiptData['lines']; foods: readonly string[] }) {
  const [names, setNames] = useState<Record<string, string>>({})
  const save = useChange('nameLines')
  const given = lines.flatMap((l) => (names[l.id]?.trim() ? [{ lineId: l.id, name: names[l.id]!.trim() }] : []))
  return (
    <Section title="Name these">
      <Card className="p-4">
        <form className="flex flex-col gap-3.5" onSubmit={(event) => { event.preventDefault(); if (given.length > 0) void save.run({ receiptId, names: given }) }}>
          {lines.map((l) => (
            <Field key={l.id} label={<span className="flex gap-3"><span className="min-w-0 flex-1 font-mono break-words">{l.rawText}</span><span className="money">{formatMoney(l.cents)}</span></span>}>
              <Input list="foods" maxLength={120} autoComplete="off" placeholder="What is it?" value={names[l.id] ?? ''} onChange={(e) => setNames({ ...names, [l.id]: e.target.value })} />
            </Field>
          ))}
          <datalist id="foods">{foods.map((f) => <option key={f} value={f} />)}</datalist>
          <Button type="submit" disabled={save.isBusy || given.length === 0}>Save names</Button>
        </form>
      </Card>
    </Section>
  )
}
