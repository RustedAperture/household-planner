import { auth } from '@/server/auth'

/** Agents read these to find out how to ask for access. */
export const GET = (request: Request) => auth().handler(request)
