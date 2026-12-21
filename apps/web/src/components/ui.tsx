'use client'

import { cva, type VariantProps } from 'class-variance-authority'
import { clsx, type ClassValue } from 'clsx'
import { Check, ChevronDown, ChevronRight, Minus, Plus, Search, X, type LucideIcon } from 'lucide-react'
import { AnimatePresence, useIsPresent } from 'motion/react'
import * as m from 'motion/react-m'
import { Dialog, Switch as RadixSwitch } from 'radix-ui'
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type RefObject, type TextareaHTMLAttributes } from 'react'
import { twMerge } from 'tailwind-merge'
import { FAST, SLIDE } from '@/client/motion'
import { Link } from '@/client/router'

export const cn = (...classes: ClassValue[]) => twMerge(clsx(classes))

const button = cva('flex shrink-0 items-center justify-center gap-2 rounded-[10px] border px-4 text-base font-medium whitespace-nowrap no-underline disabled:opacity-60', {
  variants: {
    look: {
      primary: 'border-primary bg-primary text-white',
      outline: 'border-input bg-card text-foreground',
      danger: 'border-input bg-card text-danger',
    },
    size: { big: 'h-12', small: 'h-11 px-3.5 text-[15px]', icon: 'size-12 px-0', smallIcon: 'size-11 px-0' },
  },
  defaultVariants: { look: 'primary', size: 'big' },
})

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof button> {
  icon?: LucideIcon
  href?: string
}

export function Button({ look, size, icon: Icon, href, className, children, ...props }: ButtonProps) {
  const content = (
    <>
      {Icon && <Icon aria-hidden size={size === 'smallIcon' || size === 'icon' ? 20 : 18} className="shrink-0" />}
      {children}
    </>
  )
  const classes = cn(button({ look, size }), className)
  return href ? (
    <Link href={href} className={classes} aria-label={props['aria-label']}>{content}</Link>
  ) : (
    <button type="button" className={classes} {...props}>{content}</button>
  )
}

export function IconButton({ icon: Icon, label, href, className, ...props }: { icon: LucideIcon; label: string; href?: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const classes = cn('flex size-11 shrink-0 items-center justify-center rounded-[10px] text-foreground disabled:opacity-40', className)
  return href && !props.disabled ? (
    <Link href={href} aria-label={label} className={classes}><Icon aria-hidden size={22} /></Link>
  ) : (
    <button type="button" aria-label={label} className={classes} {...props}><Icon aria-hidden size={22} /></button>
  )
}

export const Card = ({ className, children }: { className?: string; children: ReactNode }) => <div className={cn('flex flex-col rounded-[14px] border bg-card px-4', className)}>{children}</div>

/** Rows in a card, with a line between them. */
export const Rows = ({ className, children }: { className?: string; children: ReactNode }) => <Card className={cn('divide-y', className)}>{children}</Card>

export function Row({ className, href, onClick, children }: { className?: string; href?: string; onClick?: () => void; children: ReactNode }) {
  const classes = cn('flex min-h-14 w-full items-center gap-3 text-left', className)
  if (href) return <Link href={href} className={cn(classes, 'text-inherit no-underline')}>{children}</Link>
  if (onClick) return <button type="button" onClick={onClick} className={classes}>{children}</button>
  return <div className={classes}>{children}</div>
}

/** A row's main text with an optional second line. */
export const Words = ({ title, sub, className }: { title: ReactNode; sub?: ReactNode; className?: string }) => (
  <span className={cn('flex min-w-0 flex-1 flex-col gap-0.5 py-2', className)}>
    <span className="font-medium">{title}</span>
    {sub && <span className="text-sm text-muted-foreground">{sub}</span>}
  </span>
)

export const Forward = () => <ChevronRight aria-hidden size={18} className="shrink-0 text-muted-foreground" />

const badge = cva('shrink-0 rounded-lg border px-2 py-0.5 text-[13px] leading-[18px] font-medium whitespace-nowrap', {
  variants: { look: { plain: 'border-muted bg-muted text-foreground', warning: 'border-warning bg-warning text-warning-foreground', primary: 'border-primary-soft bg-primary-soft text-link' } },
  defaultVariants: { look: 'plain' },
})
export const Badge = ({ look, children }: VariantProps<typeof badge> & { children: ReactNode }) => <span className={badge({ look })}>{children}</span>

export function Section({ title, side, children, className }: { title: string; side?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('flex flex-col gap-2.5', className)} aria-label={title}>
      <div className="flex items-center gap-3">
        <h2 className="flex-1 text-base leading-tight font-semibold">{title}</h2>
        {side}
      </div>
      {children}
    </section>
  )
}

const field = 'w-full rounded-[10px] border border-input bg-card px-3.5 text-base text-foreground read-only:bg-muted'

export function Input({ className, isMissing, ...props }: InputHTMLAttributes<HTMLInputElement> & { isMissing?: boolean }) {
  return <input aria-invalid={isMissing || undefined} className={cn(field, 'h-12', isMissing && 'border-[#b7791f] bg-warning', className)} {...props} />
}

export const TextArea = ({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea className={cn(field, 'field-sizing-content min-h-19 resize-none py-[11px] leading-[1.4]', className)} {...props} />

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[15px] font-medium">{label}</span>
      {children}
      {hint && <span className="text-sm text-muted-foreground">{hint}</span>}
    </label>
  )
}

/** The phone's own picker, drawn like the other controls. */
export function Choose<T extends string>({ label, value, options, onChange, className }: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void; className?: string }) {
  return (
    <span className={cn('relative flex items-center', className)}>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as T)} className="h-12 w-full appearance-none rounded-[10px] border border-input bg-card pr-9 pl-3.5 text-base font-medium">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <ChevronDown aria-hidden size={18} className="pointer-events-none absolute right-3 text-muted-foreground" />
    </span>
  )
}

/** "Category   Groceries ⌄" as one row of a card. */
export function ChooseRow<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (value: T) => void }) {
  return (
    <label className="relative flex min-h-13 items-center gap-2">
      <span className="flex-1 text-[15px] text-muted-foreground">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)} className="h-11 max-w-[62%] appearance-none bg-transparent pr-6 text-right font-medium">
        {options.map((o) => <option key={o.value} value={o.value} className="bg-card">{o.label}</option>)}
      </select>
      <ChevronDown aria-hidden size={18} className="pointer-events-none absolute right-0 text-muted-foreground" />
    </label>
  )
}

export function SearchField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="relative flex items-center">
      <Search aria-hidden size={18} className="absolute left-3.5 text-muted-foreground" />
      <input type="search" aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} className={cn(field, 'h-12 pl-[42px]')} />
    </label>
  )
}

/**
 * Shows each tap at once. When `onChange` returns a promise, taps made while it saves wait, and only the last one is sent,
 * so tapping quickly never counts from an old number. `onSaving` says when that starts and when the last one is saved.
 * `isFractional` steps by one and keeps any part, as a batch's servings can be. Otherwise a tap lands on a whole number.
 */
export function Stepper({ label, value: saved, onChange, onSaving, min = 0, max = 99, isSmall, isFractional, step = 1 }: { label: string; value: number; onChange: (value: number) => unknown; onSaving?: (isSaving: boolean) => void; min?: number; max?: number; isSmall?: boolean; isFractional?: boolean; step?: 0.5 | 1 }) {
  const size = isSmall ? 'smallIcon' : 'icon'
  const [mine, setMine] = useState<number | null>(null)
  const value = mine ?? saved
  const save = useRef(onChange)
  save.current = onChange
  const next = useRef<number | null>(null)
  const isSaving = useRef(false)
  const set = async (count: number) => {
    next.current = count
    setMine(count)
    if (isSaving.current) return
    isSaving.current = true
    onSaving?.(true)
    while (next.current !== null) {
      const sending = next.current
      next.current = null
      await save.current(sending)
    }
    isSaving.current = false
    onSaving?.(false)
    setMine(null)
  }
  return (
    <span role="group" aria-label={label} className="flex items-center gap-2">
      <Button look="outline" size={size} icon={Minus} aria-label={`${step === 1 ? 'One' : 'Half'} fewer: ${label}`} disabled={value <= min} onClick={() => void set(Math.max(min, (isFractional ? value : Math.ceil(value / step) * step) - step))} />
      <span aria-live="polite" className={cn('money w-9 text-center font-semibold', isSmall ? 'text-lg' : 'text-2xl')}>{Number(value.toFixed(2))}</span>
      <Button look="outline" size={size} icon={Plus} aria-label={`${step === 1 ? 'One' : 'Half'} more: ${label}`} disabled={value >= max} onClick={() => void set(Math.min(max, (isFractional ? value : Math.floor(value / step) * step) + step))} />
    </span>
  )
}

export const StepperRow = (props: Parameters<typeof Stepper>[0]) => (
  <div className="flex items-center gap-3">
    <span className="flex-1 font-medium">{props.label}</span>
    <Stepper {...props} />
  </div>
)

export function Switch({ label, isOn, onChange }: { label: string; isOn: boolean; onChange: (isOn: boolean) => void }) {
  return (
    <RadixSwitch.Root aria-label={label} checked={isOn} onCheckedChange={onChange} className="-mr-0.5 flex h-11 w-13 shrink-0 items-center justify-center">
      <span className={cn('flex h-7 w-12 rounded-full p-[3px]', isOn ? 'bg-primary' : 'bg-control')}>
        <m.span initial={false} animate={{ x: isOn ? 20 : 0 }} transition={{ duration: SLIDE }} className="size-[22px] rounded-full bg-white" />
      </span>
    </RadixSwitch.Root>
  )
}

export const SwitchRow = (props: Parameters<typeof Switch>[0]) => (
  <div className="flex min-h-[54px] items-center gap-3">
    <span className="flex-1 font-medium">{props.label}</span>
    <Switch {...props} />
  </div>
)

export function CheckBox({ label, isOn, onChange }: { label: string; isOn: boolean; onChange: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={isOn} aria-label={label} onClick={onChange} className="-mr-0.5 -ml-2 flex size-11 shrink-0 items-center justify-center">
      <span className="relative flex size-[26px] rounded-lg border-[1.5px] border-control bg-card">
        <AnimatePresence initial={false}>
          {isOn && (
            <m.span key="on" initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: FAST }} className="absolute -inset-[1.5px] flex items-center justify-center rounded-lg bg-primary">
              <Check aria-hidden size={17} strokeWidth={3} className="text-white" />
            </m.span>
          )}
        </AnimatePresence>
      </span>
    </button>
  )
}

/**
 * The raised highlight behind the picked choice. With an `id` it slides to whichever choice turns on a `Thumb` with the same `id`.
 * Render one in every choice and turn on the picked one's.
 */
export function Thumb({ id, isOn, className }: { /** Leave out inside a page that moves: a sliding one trails its row when content above it changes. */ id?: string; isOn: boolean; className?: string }) {
  const look = cn('absolute inset-0 rounded-[9px] bg-thumb shadow-[0_1px_3px_rgba(0,0,0,.12)]', className)
  if (id === undefined) return isOn ? <span data-thumb aria-hidden className={look} /> : null
  return (
    // Leaving through AnimatePresence lets motion measure where the old highlight was.
    <AnimatePresence initial={false}>
      {isOn && <m.span key="on" layoutId={id} data-thumb aria-hidden transition={{ duration: SLIDE }} className={look} />}
    </AnimatePresence>
  )
}

/** Two or three choices side by side, with one picked. */
export function Segments<T extends string>({ label, options, value, onChange, isCompact, isDisabled }: { label: string; options: readonly T[]; value: T; onChange: (value: T) => void; isCompact?: boolean; isDisabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn('flex rounded-xl bg-track p-1', isCompact && 'rounded-[10px] p-[3px]')}>
      {options.map((option) => (
        <button key={option} type="button" role="radio" aria-checked={option === value} disabled={isDisabled} onClick={() => onChange(option)} className={cn('relative h-11 flex-1 rounded-[9px] px-4 text-[15px] font-medium whitespace-nowrap', option === value ? 'text-foreground' : 'text-muted-foreground')}>
          <Thumb isOn={option === value} />
          <span className="relative">{option}</span>
        </button>
      ))}
    </div>
  )
}

/** Fades a row that slides sideways on each side that has more to slide to. */
export function useEdgeFade(width = '3.5rem') {
  const ref = useRef<HTMLDivElement>(null)
  const [ends, setEnds] = useState({ isStart: true, isEnd: true })
  const measure = () => {
    const row = ref.current
    if (!row) return
    const next = { isStart: row.scrollLeft <= 1, isEnd: row.scrollLeft + row.clientWidth >= row.scrollWidth - 1 }
    setEnds((was) => (was.isStart === next.isStart && was.isEnd === next.isEnd ? was : next))
  }
  // After every render, as what is in the row can change.
  useEffect(measure)
  useEffect(() => {
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])
  const maskImage = `linear-gradient(to right, ${ends.isStart ? '#000' : 'transparent'}, #000 ${width}, #000 calc(100% - ${width}), ${ends.isEnd ? '#000' : 'transparent'})`
  return { ref, onScroll: measure, style: { maskImage } }
}

export function Chips<T extends string>({ label, options, value, onChange, icons }: { label: string; options: readonly T[]; value: T | readonly T[]; onChange: (value: T) => void; icons?: Partial<Record<T, LucideIcon>> }) {
  // Narrow, so the chip at the edge stays solid enough to read.
  const fade = useEdgeFade('1.5rem')
  return (
    <div role="group" aria-label={label} {...fade} className="no-bar flex gap-2 overflow-x-auto wide:flex-wrap">
      {options.map((option) => {
        const Icon: LucideIcon | undefined = icons?.[option]
        const isOn = Array.isArray(value) ? value.includes(option) : value === option
        return (
          <button key={option} type="button" aria-pressed={isOn} onClick={() => onChange(option)} className={cn('flex h-11 shrink-0 items-center gap-1.5 rounded-[10px] border px-3.5 text-[15px] font-medium', isOn ? 'border-foreground bg-foreground text-background' : 'bg-card')}>
            {Icon && <Icon aria-hidden size={16} />}
            {option}
          </button>
        )
      })}
    </div>
  )
}

// Clipped only while it moves, so focus rings and shadows inside show once it has settled.
const CLOSED = { height: 0, opacity: 0, overflow: 'hidden' }
const OPEN = { height: 'auto', opacity: 1, transitionEnd: { overflow: 'visible' } }

/**
 * A list row that opens when added and closes up when it leaves, so the rows below glide instead of jumping.
 * A leaving row can't be tapped or read. The caller wraps the rows in `AnimatePresence initial={false}`.
 */
export function ListRow({ children }: { children: ReactNode }) {
  const isPresent = useIsPresent()
  return (
    <m.div initial={CLOSED} animate={OPEN} exit={CLOSED} inert={!isPresent} aria-hidden={!isPresent || undefined}>
      {children}
    </m.div>
  )
}

/** What sits under a header that folds. It opens and closes in height. */
export function Folding({ isOpen, children }: { isOpen: boolean; children: ReactNode }) {
  return <AnimatePresence initial={false}>{isOpen && <ListRow key="open">{children}</ListRow>}</AnimatePresence>
}

/** The arrow on a header that folds. It points up while open. */
export function FoldArrow({ isOpen, size = 18, className }: { isOpen: boolean; size?: number; className?: string }) {
  return (
    <m.span aria-hidden initial={false} animate={{ rotate: isOpen ? 180 : 0 }} className={cn('flex', className)}>
      <ChevronDown size={size} />
    </m.span>
  )
}

// What on the page last opened a sheet: where focus goes when a sheet opened from another sheet closes.
let pageOpener: HTMLElement | null = null

/** A panel that slides up over the screen. Esc, the cross and tapping outside all close it. */
export function Sheet({ title, sub, isOpen, onClose, children }: { title: string; sub?: ReactNode; isOpen: boolean; onClose: () => void; children: ReactNode }) {
  const opener = useRef<HTMLElement | null>(null)
  return (
    <Dialog.Root open={isOpen} onOpenChange={(next) => !next && onClose()}>
      {/* `propagate`, so the sheet still slides away when its screen removes it rather than closing it. */}
      <AnimatePresence propagate>
        {isOpen && (
          <SheetPanel key="sheet" title={title} sub={sub} opener={opener}>
            {children}
          </SheetPanel>
        )}
      </AnimatePresence>
    </Dialog.Root>
  )
}

function SheetPanel({ title, sub, opener, children }: { title: string; sub?: ReactNode; opener: RefObject<HTMLElement | null>; children: ReactNode }) {
  const isPresent = useIsPresent()
  const [isDesk] = useState(() => matchMedia('(min-width: 1100px)').matches)
  const away = isDesk ? { opacity: 0, scale: 0.96 } : { y: '100%' }
  return (
    <Dialog.Portal forceMount>
      <Dialog.Overlay forceMount asChild>
        <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: FAST }} className={cn('fixed inset-0 z-30 bg-black/50', !isPresent && 'pointer-events-none')} />
      </Dialog.Overlay>
      <Dialog.Content
        forceMount
        asChild
        aria-describedby={undefined}
        // Radix gives focus back only to a `Dialog.Trigger`, and no sheet here has one.
        onOpenAutoFocus={() => {
          const active = document.activeElement
          const isOpener = active instanceof HTMLElement && active !== document.body
          opener.current = isOpener ? active : pageOpener
          if (isOpener && !active.closest('[role="dialog"]')) pageOpener = active
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          // A sheet that another replaced finishes leaving after the new one has taken focus.
          if (document.activeElement?.closest('[role="dialog"]')) return
          ;(opener.current?.isConnected ? opener.current : pageOpener)?.focus()
        }}
      >
        <m.div layoutScroll initial={away} animate={{ opacity: 1, scale: 1, y: 0 }} exit={away} inert={!isPresent} className="clear-sides-sheet fixed inset-x-0 bottom-(--keyboard) z-40 mx-auto flex max-h-[calc(var(--visible)*0.92)] max-w-2xl flex-col gap-[18px] overflow-y-auto overscroll-contain rounded-t-[20px] bg-sheet pt-3 pb-[max(24px,env(safe-area-inset-bottom))] desk:top-[calc(var(--visible)/2)] desk:bottom-auto desk:max-w-lg desk:-translate-y-1/2 desk:rounded-[20px] desk:pt-6">
          <div aria-hidden className="h-[5px] w-11 shrink-0 self-center rounded-full bg-input desk:hidden" />
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <Dialog.Title className="text-[22px] leading-tight font-semibold tracking-[-0.01em]">{title}</Dialog.Title>
              {sub && <p className="mt-0.5 text-[15px] text-muted-foreground">{sub}</p>}
            </div>
            <Dialog.Close asChild><IconButton icon={X} label="Close" className="-mt-2 -mr-2.5" /></Dialog.Close>
          </div>
          {children}
        </m.div>
      </Dialog.Content>
    </Dialog.Portal>
  )
}

/** Asks before something that cannot be undone. */
export function Confirm({ title, text, action, isOpen, isBusy, onClose, onConfirm }: { title: string; text?: ReactNode; action: string; isOpen: boolean; isBusy?: boolean; onClose: () => void; onConfirm: () => void }) {
  return (
    <Sheet title={title} isOpen={isOpen} onClose={onClose}>
      {text && <div className="text-muted-foreground">{text}</div>}
      <div className="grid grid-cols-2 gap-2.5">
        <Button look="outline" onClick={onClose}>Cancel</Button>
        <Button onClick={onConfirm} disabled={isBusy}>{action}</Button>
      </div>
    </Sheet>
  )
}

export function Bar({ parts, isThin }: { parts: { share: number; tone: 'fill' | 'light' | 'over' }[]; isThin?: boolean }) {
  const colours = { fill: 'bg-primary', light: 'bg-primary-bar', over: 'bg-over' }
  return (
    <div aria-hidden className={cn('flex gap-0.5 overflow-hidden rounded-full bg-muted', isThin ? 'h-1.5' : 'h-2')}>
      {parts.map((p, i) => <m.div key={i} className={colours[p.tone]} initial={false} animate={{ width: `${Math.min(100, Math.max(0, p.share * 100))}%` }} />)}
    </div>
  )
}

/** A list of short words the person can add to and remove from, such as brands. */
export function WordList({ label, values, onChange, isPlain, options = [], maxLength = 120 }: { label: string; values: string[]; onChange: (values: string[]) => void; isPlain?: boolean; /** Ones to add with a tap. */ options?: readonly string[]; maxLength?: number }) {
  const inputId = useId()
  const [typed, setTyped] = useState('')
  const isSame = (a: string) => (b: string) => a.toLowerCase() === b.toLowerCase()
  const add = (text: string) => {
    const value = options.find(isSame(text.trim())) ?? text.trim()
    if (value && !values.some(isSame(value))) onChange([...values, value])
    setTyped('')
  }
  const offered = options.filter((o) => !values.some(isSame(o)) && o.toLowerCase().startsWith(typed.trim().toLowerCase()))
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={inputId} className="font-medium">{label}</label>
      {values.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {values.map((value) => (
            <span key={value} className={cn('flex h-11 items-center rounded-[10px] pl-3.5 font-medium', isPlain ? 'bg-muted' : 'bg-primary-soft text-link')}>
              {value}
              <button type="button" aria-label={`Remove ${value}`} className="flex h-11 w-10 items-center justify-center" onClick={() => onChange(values.filter((v) => v !== value))}><X aria-hidden size={16} /></button>
            </span>
          ))}
        </div>
      )}
      {/* Not a form, because it also sits inside one. */}
      <div className="flex gap-2">
        <Input
          id={inputId}
          className="h-11"
          autoComplete="off"
          enterKeyHint="done"
          maxLength={maxLength}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onBlur={() => add(typed)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
            e.preventDefault()
            add(typed)
          }}
        />
        <Button look="outline" size="smallIcon" icon={Plus} aria-label={`Add to ${label.toLowerCase()}`} onClick={() => add(typed)} />
      </div>
      {offered.length > 0 && (
        <div role="group" aria-label={`Add to ${label.toLowerCase()} with a tap`} className="flex flex-wrap gap-2">
          {/* Keeps the keyboard up, or leaving the box would add the half-typed word first. */}
          {offered.map((o) => <button key={o} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => add(o)} className="flex h-11 items-center gap-1.5 rounded-[10px] border bg-card px-3.5 text-[15px] font-medium"><Plus aria-hidden size={16} className="text-muted-foreground" />{o}</button>)}
        </div>
      )}
    </div>
  )
}
