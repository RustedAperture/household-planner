'use client'

import dynamic from 'next/dynamic'

/** Everything comes from the household's own data and this phone, so there is nothing to draw on the server. */
export const Shell = dynamic(() => import('./app').then((m) => m.App), { ssr: false })
