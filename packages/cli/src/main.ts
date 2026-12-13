import path from 'node:path'
import { parseArgs } from 'node:util'
import { createHousehold, makePhoneCode, RuleError } from '@planner/core'
import { formatMoney } from '@planner/core/domain'
import { backup, restore } from './backup'
import { appUrl, backupDir, dataDir, migrationsDir, open } from './data'
import { makeDemo } from './demo'
import { runImport } from './import'

const HELP = `Household planner

  install --name "Our house" [--time-zone America/Toronto]   Create the household and the first invite code
  phone-code --email you@example.com                         A new-phone code, for when nobody can sign in
  demo                                                       Create a made-up household to try the app
  backup [--to folder] [--keep 30]                           Copy the database and photos. Safe while the app runs
  restore <backup file>                                      Put a backup in place. Stop the app first
  import <folder> [--dry-run]                                Bring in an unzipped Notion export. Try --dry-run first
`

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { name: { type: 'string' }, 'time-zone': { type: 'string' }, email: { type: 'string' }, to: { type: 'string' }, keep: { type: 'string' }, 'dry-run': { type: 'boolean' } },
})

const joinLink = (code: string) => `${appUrl()}/join#${encodeURIComponent(code)}`

const commands: Record<string, () => void | Promise<void>> = {
  install() {
    const timeZone = values['time-zone'] ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    const { code } = createHousehold(open(), { name: values.name ?? 'Our household', timeZone })
    console.log(`The household is ready, in the ${timeZone} time zone.\n\nOpen this on your phone within 24 hours:\n  ${joinLink(code)}\n\nOr enter this code: ${code}`)
  },
  'phone-code'() {
    if (!values.email) throw new RuleError('bad-input', 'Add --email and the email that person uses here.')
    const { code } = makePhoneCode(open(), values.email)
    console.log(`Open this on the phone within 10 minutes:\n  ${joinLink(code)}\n\nOr enter this code: ${code}`)
  },
  demo() {
    const { codes } = makeDemo(open())
    console.log('The demo household is ready. Each link works once, for 24 hours.\n')
    for (const { name, code } of codes) console.log(`  ${name}: ${joinLink(code)}`)
  },
  async backup() {
    const { file, photosCopied, lostPhotos, removed } = await backup({ dataDir: dataDir(), to: path.resolve(values.to ?? backupDir()), keep: Number(values.keep ?? 30) })
    console.log(`Saved and checked: ${file}\nNew photos copied: ${photosCopied}. Old backups removed: ${removed}.`)
    if (lostPhotos) console.error(`${lostPhotos} photos were already missing from the app’s data folder.`)
  },
  restore() {
    const from = positionals[1]
    if (!from) throw new RuleError('bad-input', 'Add the backup file to restore.')
    const { aside, lostPhotos } = restore({ from: path.resolve(from), dataDir: dataDir(), migrationsDir: migrationsDir() })
    console.log(`Restored. Start the app again.${aside ? `\nWhat was there before is at ${aside}.` : ''}\nIf you removed a person, phone or ChatGPT since this backup, remove them again in Settings.`)
    if (lostPhotos) console.error(`${lostPhotos} photos are missing from this backup.`)
  },
  async import() {
    const folder = positionals[1]
    if (!folder) throw new RuleError('bad-input', 'Add the folder with the unzipped Notion export.')
    const isDryRun = values['dry-run'] ?? false
    const { report, backupFile } = await runImport({ folder: path.resolve(folder), dataDir: dataDir(), backups: backupDir(), migrationsDir: migrationsDir(), isDryRun })
    console.log(isDryRun ? 'Trial run. Nothing was saved.\n' : 'Imported.\n')
    for (const { name, found, imported } of report.counts) console.log(`  ${name.padEnd(15)} ${imported} of ${found}`)
    const { found, confirmed, toReview } = report.receiptTotals
    console.log(`\n  Receipts in Notion add up to ${formatMoney(found)}: ${formatMoney(confirmed)} confirmed here, ${formatMoney(toReview)} to review.`)
    for (const [heading, lines] of report.notes) console.log(`\n${heading}:\n${lines.map((line) => `  - ${line}`).join('\n')}`)
    if (backupFile) console.log(`\nTo take this back, stop the app and run: restore ${backupFile}`)
  },
}

const command = commands[positionals[0] ?? '']
if (!command) {
  console.log(HELP)
  process.exit(positionals[0] ? 1 : 0)
}
try {
  await command()
} catch (error) {
  if (!(error instanceof RuleError)) throw error
  console.error(error.message)
  process.exit(1)
}
