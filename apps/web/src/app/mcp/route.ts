import { requireMcpAuth } from '@better-auth/mcp'
import { auth } from '@/server/auth'
import { env } from '@/server/env'
import { serveAgent } from '@/server/mcp'

const serve = (request: Request) => requireMcpAuth(auth(), serveAgent, { resource: env.mcpUrl })(request)

export { serve as GET, serve as POST, serve as DELETE }
