'use client'

import { formatMoney } from '@planner/core/domain'
import { Button, Card, Forward, Input, Section } from '@/components/ui'
import type { ReceiptData } from './receipts'

interface Props {
  lines: ReceiptData['lines']
  /** Every food the household knows, offered while typing. */
  foods: readonly string[]
  /** What was typed so far, by line. */
  names: Record<string, string>
  isBusy: boolean
  canSave: boolean
  onChange: (names: Record<string, string>) => void
  onSave: () => void
  onOpen: (lineId: string) => void
}

/** The items that only have what the receipt printed. All of them can be named at once, and none has to be. */
export const NameLines = ({ lines, foods, names, isBusy, canSave, onChange, onSave, onOpen }: Props) => (
  <Section title="Name these">
    <Card className="p-4 pt-2">
      <form className="flex flex-col gap-2" onSubmit={(event) => { event.preventDefault(); if (canSave) onSave() }}>
        {lines.map((l) => (
          <div key={l.id} className="flex flex-col">
            <button type="button" onClick={() => onOpen(l.id)} className="flex min-h-11 items-center gap-2 text-left text-[15px] font-medium">
              <span className="min-w-0 flex-1 font-mono break-words">{l.rawText}</span>
              <span className="money">{formatMoney(l.cents)}</span>
              <Forward />
            </button>
            <Input aria-label={`Name for ${l.rawText}`} list="foods" maxLength={120} autoComplete="off" placeholder="What is it?" value={names[l.id] ?? ''} onChange={(e) => onChange({ ...names, [l.id]: e.target.value })} />
          </div>
        ))}
        <datalist id="foods">{foods.map((f) => <option key={f} value={f} />)}</datalist>
        <Button type="submit" className="mt-1.5" disabled={isBusy || !canSave}>Save names</Button>
      </form>
    </Card>
  </Section>
)
