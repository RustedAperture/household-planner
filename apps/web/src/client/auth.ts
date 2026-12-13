'use client'

import { oauthProviderClient } from '@better-auth/oauth-provider/client'
import { passkeyClient } from '@better-auth/passkey/client'
import { createAuthClient } from 'better-auth/client'
import { magicLinkClient } from 'better-auth/client/plugins'

export const authClient = createAuthClient({ plugins: [passkeyClient(), magicLinkClient(), oauthProviderClient()] })

/** A phone's own sign-in box can be closed by the person, which is not an error. */
export function passkeyProblem(error: { message?: string; code?: string; status?: number } | null | undefined): string {
  if (!error) return 'Something went wrong. Try again.'
  if (/cancel|abort|not allowed|timed out/i.test(`${error.code} ${error.message}`)) return 'Nothing was signed in. Try again when you’re ready.'
  if (!error.status) return error.message ?? 'No signal. Try again when you’re back online.'
  return error.message ?? 'That did not work. Try again.'
}
