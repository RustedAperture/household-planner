import { sendPrepAlerts } from '@planner/core'
import { db } from './db'
import { pushTo } from './push'

const EVERY_MS = 60_000
// Next.js can load this module more than once, and two loops would push every alert twice.
const shared = globalThis as { plannerPrepAlerts?: boolean }

/** Sends due prep alerts once a minute, for as long as the server runs. */
export function startPrepAlerts() {
  if (shared.plannerPrepAlerts) return
  shared.plannerPrepAlerts = true
  const turn = async () => {
    try {
      await sendPrepAlerts(db(), Date.now(), pushTo)
    } catch (error) {
      console.error('Sending prep alerts had a fault:', (error as Error).name)
    }
    setTimeout(turn, EVERY_MS)
  }
  void turn()
}
