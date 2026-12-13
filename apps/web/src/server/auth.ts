import { randomUUID } from 'node:crypto'
import { cimd } from '@better-auth/cimd'
import { fetchClientMetadataResource } from '@better-auth/cimd/node'
import { mcp } from '@better-auth/mcp'
import { passkey } from '@better-auth/passkey'
import { actorFor, findInvite, redeemInvite, RuleError } from '@planner/core'
import { eq, schema } from '@planner/database'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError } from 'better-auth/api'
import { jwt, magicLink } from 'better-auth/plugins'
import { z } from 'zod'
import { db } from './db'
import { env } from './env'
import { canTryCode } from './limits'
import { sendSignInLink } from './mail'

const joining = z.object({ code: z.string().min(1).max(40), name: z.string().trim().min(1).max(60).optional(), email: z.email().max(200).optional() })

const refuse = (message: string) => new APIError('BAD_REQUEST', { message })

function readJoining(context: string | null | undefined) {
  let value: unknown
  try {
    value = JSON.parse(context ?? '')
  } catch {
    throw refuse('Enter your invite code.')
  }
  const parsed = joining.safeParse(value)
  if (!parsed.success) throw refuse('Check your code, name and email.')
  return parsed.data
}

function create() {
  const database = db()
  return betterAuth({
    appName: 'Household planner',
    baseURL: env.appUrl,
    secret: env.secret,
    database: drizzleAdapter(database, { provider: 'sqlite', schema }),
    telemetry: { enabled: false },
    session: { expiresIn: 180 * 24 * 60 * 60, updateAge: 24 * 60 * 60 },
    rateLimit: {
      enabled: process.env.NODE_ENV === 'production',
      window: 60,
      max: 100,
      customRules: { '/sign-in/magic-link': { window: 600, max: 5 }, '/oauth2/register': { window: 600, max: 20 } },
    },
    advanced: { ipAddress: { ipAddressHeaders: [env.ipHeader] }, cookiePrefix: 'planner' },
    // Names change through the household's own rules, which keep the history.
    disabledPaths: ['/update-user', '/change-email', '/delete-user', '/sign-up/email', '/sign-in/email', '/sign-in/social'],
    databaseHooks: {
      session: {
        create: {
          async before(session) {
            if (!actorFor(database, session.userId)) throw new APIError('FORBIDDEN', { message: 'You are not in this household any more.' })
          },
        },
      },
    },
    plugins: [
      passkey({
        rpID: env.host,
        rpName: 'Household planner',
        origin: env.appUrl,
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        registration: {
          requireSession: false,
          /** Nobody can make an account without a code. The code is only used up after the phone's passkey is checked. */
          resolveUser({ ctx, context }) {
            const { code, name, email } = readJoining(context)
            if (!canTryCode(ctx.headers ?? new Headers())) throw new APIError('TOO_MANY_REQUESTS', { message: 'Too many tries. Wait ten minutes.' })
            const invite = findInvite(database, code)
            if (!invite) throw refuse('That code has expired or was already used.')
            if (invite.kind === 'phone') return { id: invite.userId!, name: invite.personName! }
            if (!name || !email) throw refuse('Add your name and email.')
            if (database.select().from(schema.user).where(eq(schema.user.email, email.toLowerCase())).get()) throw refuse('Someone here already uses that email.')
            return { id: randomUUID(), name }
          },
          afterVerification({ user, context }) {
            // With no code, this is a signed-in person adding a passkey to the phone in their hand.
            if (!context) return
            const { code, name, email } = readJoining(context)
            try {
              return { userId: redeemInvite(database, code, name && email ? { userId: user.id, name, email } : null) }
            } catch (error) {
              throw error instanceof RuleError ? refuse(error.message) : error
            }
          },
        },
      }),
      magicLink({
        disableSignUp: true,
        expiresIn: 600,
        storeToken: 'hashed',
        async sendMagicLink({ email, token }) {
          const person = database.select({ id: schema.user.id }).from(schema.user).where(eq(schema.user.email, email.toLowerCase())).get()
          // Says nothing, so the page cannot be used to find out who lives here.
          if (!person || !actorFor(database, person.id)) return
          // Our own page asks for a tap first, because some mail apps open links before the person does.
          // Not waited for: a slower answer or an error would also say that this person lives here.
          void sendSignInLink(email, `${env.appUrl}/sign-in?token=${encodeURIComponent(token)}`).catch((error) => console.error('A sign-in link could not be sent.', error))
        },
      }),
      jwt(),
      mcp({
        loginPage: '/sign-in',
        consentPage: '/consent',
        resource: env.mcpUrl,
        // ChatGPT registers itself. A client can do nothing until a person signs in and approves it.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
      }),
      cimd({ fetchClientMetadataResource, metadataProfile: 'mcp-2026-07-28' }),
    ],
  })
}

const shared = globalThis as { plannerAuth?: ReturnType<typeof create> }
export const auth = () => (shared.plannerAuth ??= create())
