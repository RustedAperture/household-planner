/** The website an agent's access is sent to, or null when the address is no good. The agent picks its own name, so only this says who is asking. */
export function accessGoesTo(redirectUri: string | undefined): string | null {
  const url = URL.parse(redirectUri ?? '')
  if (!url) return null
  return /^https?:$/.test(url.protocol) ? url.host : `an app on this device (${url.protocol.slice(0, -1)})`
}
