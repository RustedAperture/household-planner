import { parseArgs } from 'node:util'
import { createHousehold, makePhoneCode, RuleError } from '@planner/core'
import { appUrl, open } from './data'
import { makeDemo } from './demo'

const HELP = `Household planner

  install --name "Our house" [--time-zone America/Toronto]   Create the household and the first invite code
  phone-code --email you@example.com                         A new-phone code, for when nobody can sign in
  demo                                                       Create a made-up household to try the app
`

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { name: { type: 'string' }, 'time-zone': { type: 'string' }, email: { type: 'string' } },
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
