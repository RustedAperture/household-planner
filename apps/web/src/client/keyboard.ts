/**
 * Tells the page how much of it the keyboard covers, so bars and pop-ups can sit above it.
 * Android makes the page shorter by itself. An iPhone only slides the page, so it has to be measured.
 */
export function watchKeyboard() {
  const view = window.visualViewport
  if (!view) return
  const measure = () => {
    // Zooming in with two fingers also makes the visible part smaller.
    const isZoomed = view.scale > 1.01
    const covered = isZoomed ? 0 : Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop))
    document.documentElement.style.setProperty('--keyboard', `${covered}px`)
    document.documentElement.style.setProperty('--visible', isZoomed ? '100dvh' : `${Math.round(view.height)}px`)
  }
  const showField = () => {
    measure()
    const field = document.activeElement
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.scrollIntoView({ block: 'nearest' })
  }
  view.addEventListener('resize', showField)
  view.addEventListener('scroll', measure)
  measure()
}
