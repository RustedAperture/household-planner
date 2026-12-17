'use client'

import { THEMES } from '@/client/themes'
import { ArrowLeft, Bean, Beef, Camera, ChevronLeft, Clock, House, Leaf, Settings, ShoppingCart, Soup, Star, Wallet, WifiOff, type LucideIcon } from 'lucide-react'
import * as m from 'motion/react-m'
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { NoSignalError, sendPhoto } from '@/client/api'
import { back, go, Link, pagePlace, useRoute } from '@/client/router'
import { lastSavedList } from '@/client/saved'
import { shortDate } from '@planner/core/domain'
import { Button, cn, IconButton, Thumb, useEdgeFade } from './ui'

/** Keeps a page's content in the middle of a big screen. `Screen` says how wide. */
export const PAGE = 'mx-auto w-full max-w-(--page)'

/**
 * A frame that always matches what can be seen. Only its inside scrolls, so the bars stay put whatever
 * the browser's own bars and the keyboard do. Every page with a menu is as wide as the next, so nothing
 * moves from one to another. A question on its own stays narrow.
 */
/** `isSplit`: on a wide screen the page stays still and each `Column` scrolls on its own. */
export function Screen({ children, isNarrow, isSplit }: { children: ReactNode; isNarrow?: boolean; isSplit?: boolean }) {
  const frame = useRef<HTMLDivElement>(null)
  const [place] = useState(pagePlace)
  const { search } = useRoute()
  useEffect(() => place.follow(frame.current!.scrollTop), [place, search])
  useLayoutEffect(() => {
    const el = frame.current!
    if (place.top === 0) return
    const put = () => void (el.scrollTop = place.top)
    put()
    // The page may still be short while its data arrives.
    const grown = new ResizeObserver(() => (el.scrollTop < place.top ? put() : grown.disconnect()))
    grown.observe(el.firstElementChild!)
    const stop = setTimeout(() => grown.disconnect(), 1_500)
    return () => {
      clearTimeout(stop)
      grown.disconnect()
    }
  }, [place])
  return (
    <m.div layoutScroll ref={frame} data-frame onScroll={(e) => place.keep(e.currentTarget.scrollTop)} className={cn('fixed top-0 right-0 bottom-(--keyboard) left-(--side) overflow-x-hidden overflow-y-auto overscroll-y-contain', '[--page:42rem]', !isNarrow && 'wide:[--page:68rem]', isSplit && 'wide:overflow-y-hidden')}>
      <div className={cn('clear-sides flex min-h-full flex-col pt-[env(safe-area-inset-top)]', isSplit && 'wide:h-full')}>{children}</div>
    </m.div>
  )
}

export function Top({ title, parent, right, sub }: { title: string; parent?: string; right?: ReactNode; sub?: string }) {
  useEffect(() => void (document.title = title), [title])
  return (
    <header className={cn(PAGE, 'flex items-center gap-1 px-5 pt-4 pb-3')}>
      {parent && <IconButton icon={ChevronLeft} label="Back" className="-ml-3" onClick={() => back(parent)} />}
      <div className="min-w-0 flex-1">
        <h1 className="text-xl leading-tight font-semibold tracking-[-0.02em]">{title}</h1>
        {sub && <p className="text-sm text-muted-foreground">{sub}</p>}
      </div>
      {right}
    </header>
  )
}

export const Body = ({ className, children }: { className?: string; children: ReactNode }) => <main className={cn(PAGE, 'flex flex-col gap-6 px-5 pt-1 pb-6', className)}>{children}</main>

/**
 * Two parts of a page next to each other where there is room, and one after the other on a phone.
 * An empty `Column` leaves the full width to the other one.
 */
export const Columns = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={cn('contents wide:grid wide:grid-cols-2 wide:items-start wide:gap-x-6 wide:gap-y-[inherit] wide:has-[>:empty]:grid-cols-1', className)}>{children}</div>
)
export const Column = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className={cn('contents wide:flex wide:min-w-0 wide:flex-col wide:gap-y-[inherit] wide:empty:hidden', className)}>{children}</div>
)

/**
 * The main action, kept at the bottom where a thumb reaches it. An iPhone asks for 34px under a bar, but its
 * line takes only the lowest 13, so the bars along the bottom share some of that room.
 */
export const Footer = ({ children }: { children: ReactNode }) => (
  <div className="bottom-bar pt-3.5 pb-[max(14px,calc(env(safe-area-inset-bottom)-10px))]">
    <div className={cn(PAGE, 'flex flex-col gap-2.5 px-5')}>{children}</div>
  </div>
)

const PLACES: { name: string; icon: LucideIcon; href: string }[] = [
  { name: 'Home', icon: House, href: '/' },
  { name: 'Trip', icon: ShoppingCart, href: '/trips' },
  { name: 'Budget', icon: Wallet, href: '/budget' },
  { name: 'Settings', icon: Settings, href: '/settings' },
]
type Place = 'Home' | 'Trip' | 'Budget' | 'Settings'

/** The menu under a thumb, or in the band a folding iPhone draws beside the page. A desktop has `SideNav` instead. */
export function Nav({ at }: { at: Place }) {
  return (
    <>
      {/* Where iOS puts its own buttons in the band: at the bottom, as the clock is at the top, and left of the middle. */}
      <nav aria-label="Main" className="fixed right-[calc(env(safe-area-inset-right)*0.31)] bottom-[max(12px,calc(env(safe-area-inset-bottom)-10px))] z-10 hidden band:flex desk:hidden">
        <div className="flex flex-col gap-1 rounded-full border bg-card p-px">
          {PLACES.map(({ name, icon: Icon, href }) => (
            <Link key={name} href={href} aria-label={name} aria-current={name === at ? 'page' : undefined} className={cn('relative flex size-11 items-center justify-center rounded-full no-underline', name === at ? 'text-link' : 'text-muted-foreground')}>
              <Thumb id="nav-band" isOn={name === at} className="rounded-full bg-primary-soft shadow-none" />
              <Icon aria-hidden size={22} strokeWidth={name === at ? 2.2 : 1.8} className="relative" />
            </Link>
          ))}
        </div>
      </nav>
      <div className="hidden h-[env(safe-area-inset-bottom)] shrink-0 band:block desk:hidden" />
      <BottomNav at={at} />
    </>
  )
}

function BottomNav({ at }: { at: Place }) {
  return (
    <nav aria-label="Main" className="bottom-bar pt-1 pb-[max(4px,calc(env(safe-area-inset-bottom)-14px))] band:hidden desk:hidden">
      <div className={cn(PAGE, 'flex px-3')}>
        {PLACES.map(({ name, icon: Icon, href }) => (
          <Link key={name} href={href} aria-current={name === at ? 'page' : undefined} className={cn('flex h-15 flex-1 flex-col items-center justify-center gap-1 text-[13px] no-underline', name === at ? 'font-semibold text-link' : 'font-medium text-muted-foreground')}>
            <Icon aria-hidden size={22} strokeWidth={name === at ? 2.2 : 1.8} />
            {name}
          </Link>
        ))}
      </div>
    </nav>
  )
}

const placeOf = (path: string): Place =>
  path.startsWith('/settings') ? 'Settings' : path.startsWith('/budget') ? 'Budget' : /^\/(trip|receipt|summary)/.test(path) ? 'Trip' : 'Home'

/** The menu on a desktop, on the left of every page. */
export function SideNav({ path }: { path: string }) {
  const at = placeOf(path)
  return (
    <nav aria-label="Main" data-side className="fixed inset-y-0 left-0 hidden w-56 flex-col gap-1 border-r bg-card p-3 pt-5 desk:flex">
      {PLACES.map(({ name, icon: Icon, href }) => (
        <Link key={name} href={href} aria-current={name === at ? 'page' : undefined} className={cn('relative flex h-12 items-center gap-3 rounded-[10px] px-3 no-underline', name === at ? 'font-semibold text-link' : 'font-medium text-muted-foreground')}>
          <Thumb id="nav-side" isOn={name === at} className="rounded-[10px] bg-primary-soft shadow-none" />
          <Icon aria-hidden size={21} className="relative" />
          <span className="relative">{name}</span>
        </Link>
      ))}
    </nav>
  )
}

const TABS = {
  Home: [['Plan', '/'], ['Food', '/dinners'], ['Pantry', '/pantry']],
  Trip: [['Shopping', '/trips'], ['Receipts', '/receipts']],
} as const

export function TabLinks({ id, tabs, at, onPick, isScrolling, dot }: { /** Names the highlight, so it slides from this row's tab to the same row's next one. */ id: string; tabs: readonly (readonly [string, string])[]; at: string; onPick?: (name: string) => void; /** Tabs keep their own width and the row slides sideways when they do not fit. */ isScrolling?: boolean; /** A dot on these tabs, read out as `label`. */ dot?: { on: readonly string[]; label: string } }) {
  const fade = useEdgeFade()
  useEffect(() => {
    if (isScrolling) fade.ref.current?.querySelector('[aria-pressed="true"], [aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [isScrolling, at, fade.ref])
  const items = tabs.map(([name, href]) => {
    const classes = cn('relative flex h-11 items-center justify-center rounded-[9px] text-[15px] font-medium no-underline', isScrolling ? 'flex-auto shrink-0 px-4' : 'flex-1', name === at ? 'text-foreground' : 'text-muted-foreground')
    const inside = <><Thumb id={id} isOn={name === at} /><span className="relative">{name}</span>{dot?.on.includes(name) && <span role="img" aria-label={dot.label} className="relative ml-1.5 size-2 shrink-0 rounded-full bg-link" />}</>
    return onPick ? (
      <button key={name} type="button" aria-pressed={name === at} className={classes} onClick={() => onPick(name)}>{inside}</button>
    ) : (
      <Link key={name} href={href} aria-current={name === at ? 'page' : undefined} className={classes}>{inside}</Link>
    )
  })
  if (!isScrolling) return <div className="flex flex-1 gap-0.5 rounded-xl bg-track p-1">{items}</div>
  return (
    <div className="flex min-w-0 flex-1 rounded-xl bg-track p-1">
      <m.div layoutScroll {...fade} className="no-bar flex flex-1 gap-0.5 overflow-x-auto rounded-[9px]">{items}</m.div>
    </div>
  )
}

export function Head({ group, at }: { group: keyof typeof TABS; at: string }) {
  useEffect(() => void (document.title = at), [at])
  return (
    <header className={cn(PAGE, 'flex items-center gap-3 px-5 pt-3.5 pb-4')}>
      <h1 className="sr-only">{at}</h1>
      <TabLinks id={`tabs-${group}`} tabs={TABS[group]} at={at} />
    </header>
  )
}

export type DinnerType = 'Protein' | 'Vegetarian protein' | 'Vegetarian' | 'Carb' | 'Easy'

export const DINNER_TYPES: Record<DinnerType, { icon: LucideIcon; className: string }> = {
  Protein: { icon: Beef, className: 'bg-protein text-protein-foreground' },
  'Vegetarian protein': { icon: Bean, className: 'bg-protein text-protein-foreground' },
  Vegetarian: { icon: Leaf, className: 'bg-vegetarian text-vegetarian-foreground' },
  Carb: { icon: Soup, className: 'bg-carb text-carb-foreground' },
  Easy: { icon: Clock, className: 'bg-easy text-easy-foreground' },
}

export function DinnerTag({ type }: { type: string }) {
  const { icon: Icon, className } = DINNER_TYPES[type as DinnerType]
  return <span role="img" aria-label={type} className={cn('flex size-8 shrink-0 items-center justify-center rounded-[9px]', className)}><Icon aria-hidden size={17} /></span>
}

/** Each person has a letter and a colour. The letter means colour is never the only clue. */
export function Avatar({ name, letter = name, position, isSmall, className }: { name: string; letter?: string; position: number; isSmall?: boolean; className?: string }) {
  const tones = [`text-white`, 'bg-[#f3c76b] text-[#3d2500]', 'bg-[#a3bde3] text-[#12284d]', 'bg-[#dfa6c2] text-[#4a1230]']
  return (
    <span role="img" aria-label={name} style={position === 0 ? { background: THEMES.Green.light.fill } : undefined} className={cn('flex shrink-0 items-center justify-center rounded-full font-semibold', isSmall ? 'size-5 text-[11px]' : 'size-[30px] text-[13px] ring-2 ring-background', tones[position % tones.length], className)}>
      {letter.slice(0, 1).toUpperCase()}
    </span>
  )
}

export function Photo({ id, alt, className, isFull }: { id: string | null; alt: string; className?: string; isFull?: boolean }) {
  return id ? (
    <img src={`/api/photos/${id}${isFull ? '' : '?small'}`} alt={alt} loading="lazy" className={cn('shrink-0 rounded-[10px] bg-photo object-cover', className)} />
  ) : (
    <span aria-hidden className={cn('flex shrink-0 items-center justify-center rounded-[10px] bg-photo text-muted-foreground', className)}><Soup size={22} strokeWidth={1.6} /></span>
  )
}

export const Stars = ({ count, size = 16 }: { count: number; size?: number }) => (
  <span role="img" aria-label={`${count} out of 5`} className="flex gap-0.5">
    {[1, 2, 3, 4, 5].map((n) => <Star key={n} aria-hidden size={size} className={n <= count ? 'fill-star text-star-line' : 'text-control'} />)}
  </span>
)

/** Takes or picks photos. The phone offers its camera by itself. */
export function PickButton({ isMany, isBusy, onFiles, children, ...look }: { isMany?: boolean; isBusy?: boolean; onFiles: (files: File[]) => void; children: ReactNode } & Pick<ComponentProps<typeof Button>, 'look' | 'size' | 'className'>) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <input ref={input} type="file" multiple={isMany} accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" className="hidden" onChange={(e) => {
        const files = [...(e.target.files ?? [])]
        e.target.value = ''
        if (files.length > 0) onFiles(files)
      }} />
      <Button {...look} icon={Camera} disabled={isBusy} onClick={() => input.current?.click()}>{children}</Button>
    </>
  )
}

/** Adds one photo to something that is already there. */
export function PhotoButton({ kind, label, onPhoto, size, className }: { kind: 'receipt' | 'dinner'; label: string; onPhoto: (photoId: string) => void; size?: 'big' | 'small'; className?: string }) {
  const [isBusy, setIsBusy] = useState(false)
  return (
    <PickButton look="outline" size={size} className={className} isBusy={isBusy} onFiles={async ([file]) => {
      setIsBusy(true)
      const photoId = await sendPhoto(file!, kind)
      setIsBusy(false)
      if (photoId) onPhoto(photoId)
    }}>
      {isBusy ? 'Saving photo…' : label}
    </PickButton>
  )
}

/** What a screen shows until its data arrives, or when it cannot. */
export function Waiting({ error, onRetry }: { error: Error | null; onRetry?: () => void }) {
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof lastSavedList>>>(null)
  const isOffline = error instanceof NoSignalError
  useEffect(() => {
    if (isOffline) void lastSavedList().then(setSaved)
  }, [isOffline])
  if (!error) return <div aria-busy className="min-h-40" />
  return (
    <div role="status" className="flex flex-col items-center gap-4 px-5 py-16 text-center">
      {isOffline ? <WifiOff aria-hidden size={28} className="text-muted-foreground" /> : null}
      <p className="text-muted-foreground">{error.message}</p>
      {saved && <Button href={`/trip?id=${saved.tripId}`}>Open the {shortDate(saved.shopOn)} list</Button>}
      {onRetry && <Button look="outline" onClick={onRetry}>Try again</Button>}
      {!isOffline && <Button look="outline" icon={ArrowLeft} onClick={() => go('/', { isReplacing: true })}>Home</Button>}
    </div>
  )
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="py-6 text-center text-muted-foreground">{children}</p>
