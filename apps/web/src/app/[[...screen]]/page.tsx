import { PATHS } from '@/client/paths'
import { Shell } from '@/client/shell'

export const dynamicParams = false
export const generateStaticParams = () => PATHS.map((path) => ({ screen: path.split('/').filter(Boolean) }))

export default function Page() {
  return <Shell />
}
