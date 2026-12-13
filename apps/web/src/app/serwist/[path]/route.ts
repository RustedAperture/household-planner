import { randomUUID } from 'node:crypto'
import { createSerwistRoute } from '@serwist/turbopack'
import { PATHS } from '@/client/paths'

// Pages name the exact script files of one build, so every build replaces all of them.
const revision = randomUUID()

export const { dynamic, dynamicParams, revalidate, generateStaticParams, GET } = createSerwistRoute({
  swSrc: 'src/app/sw.ts',
  useNativeEsbuild: true,
  globPatterns: ['.next/static/**/*.{js,css,woff2}', 'public/**/*'],
  additionalPrecacheEntries: PATHS.map((url) => ({ url, revision })),
})
