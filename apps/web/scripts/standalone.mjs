import { cp, mkdir, readdir, rm, symlink } from 'node:fs/promises'
import path from 'node:path'
import { build } from 'esbuild'

const standalone = '.next/standalone'

// Next.js leaves these two folders out of the standalone server, so it can run from a CDN instead.
const to = `${standalone}/apps/web`
await cp('.next/static', `${to}/.next/static`, { recursive: true, force: true })
await cp('public', `${to}/public`, { recursive: true, force: true })

// The command line goes next to the server as one file, so backups and imports work inside the container.
const planner = `${standalone}/planner`
await rm(planner, { recursive: true, force: true })
await mkdir(`${planner}/node_modules`, { recursive: true })
const external = ['better-sqlite3', 'sharp', 'heic-decode']
await build({ entryPoints: ['../../packages/cli/src/main.ts'], outfile: `${planner}/planner.mjs`, bundle: true, platform: 'node', format: 'esm', target: 'node24', external, logLevel: 'warning' })
const store = path.join(standalone, 'node_modules/.pnpm')
const stored = await readdir(store)
for (const name of external) {
  const folder = stored.find((s) => s.startsWith(`${name}@`))
  if (!folder) throw new Error(`Next.js did not copy ${name} into ${store}.`)
  await symlink(path.relative(`${planner}/node_modules`, path.join(store, folder, 'node_modules', name)), `${planner}/node_modules/${name}`)
}
