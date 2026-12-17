/** Next.js runs this once, when the server starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const { startPrepAlerts } = await import('./server/prep-loop')
  startPrepAlerts()
  if (!process.env.READER_URL) return
  const { startReading } = await import('./server/reading-loop')
  startReading()
}
