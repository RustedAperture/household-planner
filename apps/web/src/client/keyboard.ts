/**
 * Tells the page how much of it the keyboard covers, so bars and pop-ups can sit above it.
 * Android makes the page shorter by itself. An iPhone only slides the page, so it has to be measured.
 */
export function watchKeyboard() {
  // iOS 27.3 was the first to follow this setting. Unfolding a phone with it on can leave a page 0 tall, where no tap lands.
  // Only iOS has `standalone`. React puts the tag back if it changes before the page has started.
  const settings = document.querySelector<HTMLMetaElement>('meta[name=viewport]')
  if ('standalone' in navigator && settings) settings.content = settings.content.replace(', interactive-widget=resizes-content', '')

  const view = window.visualViewport
  if (!view) return
  const measure = () => {
    // Zooming in with two fingers also makes the visible part smaller, and a folding iPhone can give a height of -33554432.
    const isUsable = view.scale <= 1.01 && view.height > 0
    const covered = isUsable ? Math.max(0, Math.round(document.documentElement.clientHeight - view.height - view.offsetTop)) : 0
    document.documentElement.style.setProperty('--keyboard', `${covered}px`)
    document.documentElement.style.setProperty('--visible', isUsable ? `${Math.round(view.height)}px` : '100dvh')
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
