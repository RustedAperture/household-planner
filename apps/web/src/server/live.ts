import { EventEmitter } from 'node:events'

const shared = globalThis as { plannerLive?: EventEmitter }
const bus = (shared.plannerLive ??= new EventEmitter().setMaxListeners(0))

/** Tells every open screen in a household that something changed. */
export const announce = (householdId: string, rev: number) => void bus.emit(householdId, rev)

export function listen(householdId: string, onChange: (rev: number) => void): () => void {
  bus.on(householdId, onChange)
  return () => bus.off(householdId, onChange)
}
