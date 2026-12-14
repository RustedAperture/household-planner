import { schema } from '@planner/database'
import { eq } from 'drizzle-orm'
import { DEPARTMENTS } from '../domain'
import { RuleError, type Reader } from './change'
import { householdOf } from './periods'

const { tripItem } = schema

export const departmentsOf = (db: Reader, householdId: string): string[] => householdOf(db, householdId).departmentOrder ?? [...DEPARTMENTS]

/** The ones that can be put back: those that came with the app, any that have items, and any known to hold no food. */
export function hiddenDepartments(db: Reader, householdId: string): string[] {
  const shown = departmentsOf(db, householdId)
  const used = db.select({ department: tripItem.department }).from(tripItem).where(eq(tripItem.householdId, householdId)).groupBy(tripItem.department).all()
  return [...new Set([...DEPARTMENTS, ...householdOf(db, householdId).nonFoodDepartments, ...used.map((u) => u.department).sort()])].filter((d) => !shown.includes(d))
}

/** Food goes into the pantry once it is bought. Soap does not. */
export const isFoodDepartment = (db: Reader, householdId: string, department: string): boolean =>
  department !== 'Household' && !householdOf(db, householdId).nonFoodDepartments.includes(department)

export function checkDepartment(db: Reader, householdId: string, department: string | undefined) {
  const shown = departmentsOf(db, householdId)
  if (department !== undefined && !shown.includes(department)) throw new RuleError('bad-department', `Choose one of these departments: ${shown.join(', ')}.`)
}
