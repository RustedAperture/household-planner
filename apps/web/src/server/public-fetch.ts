import { lookup, type LookupAddress } from 'node:dns'
import { get } from 'node:https'
import type { IncomingMessage } from 'node:http'
import { BlockList, isIP, type LookupFunction } from 'node:net'
import { RuleError } from '@planner/core'
import { Agent, fetch } from 'undici'
import { readBody } from './body'

export type FetchProblem = 'not-allowed' | 'refused' | 'unreachable' | 'too-big'

export class PublicFetchError extends Error {
  constructor(readonly problem: FetchProblem) {
    super(problem)
  }
}

const PRIVATE = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) PRIVATE.addSubnet(address, prefix, 'ipv4')

export const isPublicAddress = (ipv4: string) => isIP(ipv4) === 4 && !PRIVATE.check(ipv4, 'ipv4')

class NotPublicError extends Error {}

/**
 * Checks the addresses a name points to while connecting, so the address that was checked is the one used.
 * IPv4 only, because devices at home can have public IPv6 addresses that this check would let through.
 */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { family: 4, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 4)
    if (addresses.length === 0 || addresses.some((a) => !isPublicAddress(a.address))) return callback(new NotPublicError(hostname), '', 4)
    if (options.all) return (callback as unknown as (error: null, addresses: LookupAddress[]) => void)(null, addresses)
    callback(null, addresses[0]!.address, 4)
  })
}

const publicOnly = new Agent({ connect: { lookup: publicLookup } })

const REFUSED = new Set([401, 402, 403, 429])
const MOST_REDIRECTS = 5
const CHALLENGE = /<title>\s*Just a moment/i

function isNotPublic(error: unknown): boolean {
  for (let cause = error; cause instanceof Error; cause = cause.cause) if (cause instanceof NotPublicError) return true
  return false
}

// "planner.example." names the same place as "planner.example".
const isSameHost = (a: string, b: string) => a.replace(/\.$/, '') === b.toLowerCase().replace(/\.$/, '')

/** A name or an address that might be inside the home network, checked before connecting. Names are checked again as they are looked up. */
function isAllowed(url: URL, ownHost: string): boolean {
  const host = url.hostname.toLowerCase()
  if (host.startsWith('[') || host === 'localhost' || host.endsWith('.localhost') || isSameHost(host, ownHost)) return false
  return isIP(host) !== 4 || isPublicAddress(host)
}

async function download(url: URL, signal: AbortSignal, isListed: boolean) {
  const headers = { 'user-agent': 'HouseholdPlanner/1.0', accept: 'text/html,application/xhtml+xml,image/*;q=0.9,*/*;q=0.8' }
  // Just One Cookbook returns 403 to undici even with the same request headers.
  if (url.protocol === 'https:' && ['www.justonecookbook.com', 'justonecookbook.com'].includes(url.hostname)) {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      get(url, { headers, signal, lookup: publicLookup, agent: false }, resolve).on('error', reject)
    })
    return {
      status: response.statusCode!, location: response.headers.location, contentType: response.headers['content-type'],
      body: response, cancel: () => response.destroy(),
    }
  }
  const response = await fetch(url, { dispatcher: isListed ? undefined : publicOnly, redirect: 'manual', signal, headers })
  return {
    status: response.status, location: response.headers.get('location'), contentType: response.headers.get('content-type'),
    body: response.body, cancel: () => response.body?.cancel(),
  }
}

/** Fetches a page or photo from the public internet for the recipe import. `extraHosts` are "host:port" pairs allowed although they are not public, only for tests. */
export async function fetchPublic(address: string, { mostBytes, ownHost, extraHosts = [] }: { mostBytes: number; ownHost: string; extraHosts?: string[] }) {
  if (!URL.canParse(address)) throw new PublicFetchError('not-allowed')
  let url = new URL(address)
  const signal = AbortSignal.timeout(10_000)
  for (let hop = 0; hop <= MOST_REDIRECTS; hop++) {
    const isListed = extraHosts.includes(url.host)
    if (url.username || url.password || (url.protocol !== 'http:' && url.protocol !== 'https:') || (!isListed && !isAllowed(url, ownHost))) throw new PublicFetchError('not-allowed')
    const response = await download(url, signal, isListed).catch((error: unknown) => {
      throw new PublicFetchError(isNotPublic(error) ? 'not-allowed' : 'unreachable')
    })
    const { location } = response
    if (response.status >= 300 && response.status < 400 && location) {
      await response.cancel()
      if (!URL.canParse(location, url)) throw new PublicFetchError('unreachable')
      url = new URL(location, url)
      continue
    }
    if (response.status < 200 || response.status >= 300) {
      await response.cancel()
      throw new PublicFetchError(REFUSED.has(response.status) ? 'refused' : 'unreachable')
    }
    const body = await readBody(response, mostBytes).catch((error: unknown) => {
      throw new PublicFetchError(error instanceof RuleError ? 'too-big' : 'unreachable')
    })
    if (CHALLENGE.test(body.subarray(0, 65_536).toString())) throw new PublicFetchError('refused')
    return { url, status: response.status, contentType: response.contentType?.split(';')[0]!.trim() ?? '', body }
  }
  throw new PublicFetchError('unreachable')
}
