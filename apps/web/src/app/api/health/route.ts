import { schema } from '@planner/database'
import { db } from '@/server/db'

export const dynamic = 'force-dynamic'

/** Docker asks this every 30 seconds. It opens the database, so a data folder the app cannot use shows at once. */
export function GET() {
  db().select().from(schema.databaseInfo).get()
  return new Response('ok')
}
