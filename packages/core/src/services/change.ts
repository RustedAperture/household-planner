import { schema, type Database } from '@planner/database'
import { and, desc, eq, sql } from 'drizzle-orm'
import type { SQLiteTable } from 'drizzle-orm/sqlite-core'

/** Everything that can read: the database, or a transaction on it. */
export type Reader = Pick<Database, 'select' | 'insert' | 'update' | 'delete' | 'transaction' | 'all' | 'get'>

export interface Actor {
  householdId: string
  userId: string
  memberId: string
  /** Set when an agent acts for this person. */
  agentId?: string
}

/** A change the household's rules do not allow. It is saved as the final answer, so sending it again gets the same one. */
export class RuleError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message)
  }
}

/** Tables whose rows a person can change. Every field change is kept, which is what undo and the original plan read. */
export const ENTITIES = {
  household: schema.household,
  member: schema.member,
  budgetCategory: schema.budgetCategory,
  budgetAmount: schema.budgetAmount,
  payPeriodStart: schema.payPeriodStart,
  paymentCard: schema.paymentCard,
  store: schema.store,
  preferredItem: schema.preferredItem,
  dinner: schema.dinner,
  plannedDinner: schema.plannedDinner,
  recipe: schema.recipe,
  recipeBatch: schema.recipeBatch,
  tripBake: schema.tripBake,
  usual: schema.usual,
  pantryItem: schema.pantryItem,
  trip: schema.trip,
  tripItem: schema.tripItem,
  checkAnswer: schema.checkAnswer,
  receipt: schema.receipt,
  receiptLine: schema.receiptLine,
  productAlias: schema.productAlias,
  receiptReading: schema.receiptReading,
  storeAlias: schema.storeAlias,
  lender: schema.lender,
  budgetMonth: schema.budgetMonth,
  budgetRow: schema.budgetRow,
  agentBudgetGrant: schema.agentBudgetGrant,
} as const

export type Entity = keyof typeof ENTITIES
export type Row<E extends Entity> = (typeof ENTITIES)[E]['$inferSelect']
type NewRow<E extends Entity> = Omit<(typeof ENTITIES)[E]['$inferInsert'], 'householdId'> & { id: string }

type AnyTable = SQLiteTable & { id: never; householdId: never }
const table = (entity: Entity) => ENTITIES[entity] as unknown as AnyTable

export function findRow<E extends Entity>(db: Reader, householdId: string, entity: E, id: string): Row<E> | undefined {
  const t = table(entity)
  const where = entity === 'household' ? eq(t.id, id) : and(eq(t.householdId, householdId), eq(t.id, id))
  return db.select().from(t).where(where).get() as Row<E> | undefined
}

/** One change being made, inside its transaction. */
export class Change {
  constructor(
    readonly db: Reader,
    readonly actor: Actor,
    readonly mutationId: string,
    /** When the person acted. */
    readonly at: number,
    readonly now: number,
    readonly rev: number,
  ) {}

  get householdId() {
    return this.actor.householdId
  }

  find<E extends Entity>(entity: E, id: string): Row<E> | undefined {
    return findRow(this.db, this.householdId, entity, id)
  }

  /** The row, or a clear refusal if it does not exist in this household. */
  need<E extends Entity>(entity: E, id: string): Row<E> {
    const row = this.find(entity, id)
    if (!row) throw new RuleError('not-found', 'That is no longer here.')
    return row
  }

  insert<E extends Entity>(entity: E, row: NewRow<E>): void {
    this.db.insert(table(entity)).values({ ...row, householdId: this.householdId } as never).run()
    this.log(entity, row.id, '*', null, this.need(entity, row.id))
  }

  update<E extends Entity>(entity: E, id: string, patch: Partial<Row<E>>): void {
    const row = this.need(entity, id) as Record<string, unknown>
    const fields = Object.entries(patch).filter(([field, value]) => value !== undefined && !isSame(row[field], value))
    if (fields.length === 0) return
    const t = table(entity)
    const where = entity === 'household' ? eq(t.id, id) : and(eq(t.householdId, this.householdId), eq(t.id, id))
    this.db.update(t).set(Object.fromEntries(fields) as never).where(where).run()
    for (const [field, value] of fields) this.log(entity, id, field, row[field] ?? null, value)
  }

  private log(entity: Entity, entityId: string, field: string, before: unknown, after: unknown) {
    this.db
      .insert(schema.changeLog)
      .values({
        householdId: this.householdId,
        mutationId: this.mutationId,
        userId: this.actor.userId,
        entity,
        entityId,
        field,
        before,
        after,
        at: this.at,
        rev: this.rev,
      })
      .run()
  }
}

export const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

export function lastChange(db: Reader, householdId: string, entity: string, entityId: string, field: string) {
  const { changeLog } = schema
  return db
    .select()
    .from(changeLog)
    .where(and(eq(changeLog.householdId, householdId), eq(changeLog.entity, entity), eq(changeLog.entityId, entityId), eq(changeLog.field, field)))
    .orderBy(desc(changeLog.seq))
    .limit(1)
    .get()
}

export const nextPosition = (db: Reader, householdId: string, entity: 'budgetCategory' | 'paymentCard' | 'store' | 'member' | 'lender'): number => {
  const t = ENTITIES[entity]
  const row = db.select({ top: sql<number | null>`max(${t.position})` }).from(t).where(eq(t.householdId, householdId)).get()
  return (row?.top ?? -1) + 1
}
