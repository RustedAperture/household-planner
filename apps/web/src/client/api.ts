'use client'

import type { MutationInputs, MutationName, MutationResult, QueryName, QueryResult } from '@planner/core'
import { QueryClient, useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { clearEverything, rememberMember, savedMember } from './saved'
import type { Crop } from './crop'
import { go } from './router'
import { showLook } from './themes'
import { toast } from './toast'

export const queryClient = new QueryClient({
  // A live message says when something changed, so answers stay good until then.
  defaultOptions: { queries: { staleTime: Infinity, gcTime: 30 * 60_000, retry: 1, retryDelay: 600, networkMode: 'always' } },
})

export class NoSignalError extends Error {}
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

const TIMEOUT_MS = 20_000

/** One request to our own server. No answer at all, for any reason, counts as no signal. */
export async function call(path: string, init: RequestInit = {}): Promise<any> {
  let response: Response
  try {
    response = await fetch(path, { ...init, headers: { ...(savedMember() && { 'x-member': savedMember()! }), ...init.headers }, signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS) })
  } catch {
    throw new NoSignalError('No signal. Try again when you’re back online.')
  }
  const isJson = response.headers.get('content-type')?.includes('application/json')
  // A proxy or a café sign-in page can answer instead of our server.
  if (!isJson) throw new NoSignalError('The server is not answering. Try again soon.')
  const value = await response.json()
  if (response.ok) return value
  if (response.status === 410) {
    await clearEverything()
    queryClient.clear()
    go('/sign-in?removed=1', { isReplacing: true })
  }
  throw new ApiError(response.status, value.code ?? 'fault', value.message ?? 'Something went wrong. Try again.')
}

export const post = (path: string, body: unknown) => call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

export async function fetchRead<N extends QueryName>(name: N, input: Record<string, string | number | undefined> = {}): Promise<QueryResult<N>> {
  const search = new URLSearchParams(Object.entries(input).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)]])))
  return call(`/api/read/${name}?${search}`)
}

export function useRead<N extends QueryName>(name: N, input: Record<string, string | number | undefined> = {}, options: { isOn?: boolean; isAskedAgain?: boolean } = {}) {
  return useQuery<QueryResult<N>>({
    queryKey: [name, input],
    queryFn: () => fetchRead(name, input),
    enabled: options.isOn ?? true,
    refetchOnMount: options.isAskedAgain ? 'always' : true,
    retry: (count, error) => !(error instanceof ApiError) && count < 1,
    placeholderData: (before) => before,
  })
}

const READER_KEY = 'planner-reader'

/** Whether the household has a program that reads receipt photos, also with no signal, and whether it runs right now. */
export function useReader(): { isSetUp: boolean; isReady: boolean } {
  const { data } = useQuery<{ isSetUp: boolean; isReady: boolean }>({
    queryKey: ['reader', {}],
    queryFn: async () => {
      const reader = await call('/api/reader')
      localStorage.setItem(READER_KEY, String(reader.isSetUp))
      return reader
    },
    refetchOnMount: 'always',
    // Nothing tells the phone when the reader starts or stops.
    refetchInterval: ({ state }) => (state.data?.isSetUp === false ? false : 15_000),
  })
  return data ?? { isSetUp: localStorage.getItem(READER_KEY) === 'true', isReady: true }
}

export type Session = QueryResult<'session'>

/** Who is signed in. The membership id is remembered so a removed phone can be told to clear itself. */
export function useSession() {
  return useQuery({
    queryKey: ['session', {}],
    queryFn: async () => {
      const before = savedMember()
      const me = await fetchRead('session')
      // Another tab can have cleared this phone while the answer was on its way.
      if (before === null || savedMember() === before) rememberMember(me.memberId)
      showLook(me)
      return me
    },
    retry: false,
  })
}

export type Refusal = Extract<MutationResult, { ok: false }>

/**
 * Sends one change. The same input keeps its id until the server answers, so trying again after a lost
 * connection can never do it twice.
 */
export function useChange<N extends MutationName>(name: N) {
  const attempt = useRef<{ key: string; id: string } | null>(null)
  const [isBusy, setIsBusy] = useState(false)

  async function run(input: MutationInputs[N], options: { onRefused?: (refusal: Refusal) => boolean | void } = {}): Promise<{ id: string; value: any } | null> {
    const key = JSON.stringify(input)
    if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() }
    const { id } = attempt.current
    setIsBusy(true)
    try {
      const result: MutationResult = await post('/api/change', { id, name, input })
      attempt.current = null
      if (result.ok) {
        await queryClient.invalidateQueries()
        return { id, value: result.value }
      }
      if (!options.onRefused?.(result)) toast(result.message)
      if (result.code === 'not-found' || result.code === 'changed-since') void queryClient.invalidateQueries()
      return null
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) go(`/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`)
      toast((error as Error).message)
      return null
    } finally {
      setIsBusy(false)
    }
  }
  return { run, isBusy }
}

export async function undo(mutationId: string) {
  try {
    const result: MutationResult = await post('/api/change', { id: crypto.randomUUID(), name: 'undo', input: { mutationId } })
    if (!result.ok) toast(result.message)
    else if ((result.value as { changedBy: string | null }).changedBy) toast(`Kept what ${(result.value as { changedBy: string }).changedBy} changed since`)
    await queryClient.invalidateQueries()
  } catch (error) {
    toast((error as Error).message)
  }
}

export async function uploadPhoto(photo: Blob, kind: 'receipt' | 'dinner', id: string): Promise<string> {
  return (await call(`/api/photos?id=${id}&kind=${kind}`, { method: 'POST', headers: { 'content-type': photo.type || 'application/octet-stream' }, body: photo, signal: AbortSignal.timeout(120_000) })).photoId
}

export async function sendPhoto(file: File, kind: 'receipt' | 'dinner'): Promise<string | null> {
  try {
    return await uploadPhoto(file, kind, crypto.randomUUID())
  } catch (error) {
    toast((error as Error).message)
    return null
  }
}

/** Cuts a square out of a photo, as a new photo. The whole one is kept. */
export async function cropPhoto(photoId: string, crop: Crop): Promise<string | null> {
  try {
    return (await post(`/api/photos/${photoId}`, { id: crypto.randomUUID(), ...crop })).photoId
  } catch (error) {
    toast((error as Error).message)
    return null
  }
}

declare global {
  interface Window {
    plannerLook: (look: { theme: string; mode: string; own?: { light: Record<string, string>; dark: Record<string, string> } }) => void
  }
}
