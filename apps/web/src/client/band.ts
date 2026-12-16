/** Marks the page while the phone draws a band down its right side only, as a folding iPhone does beside the page. */
export function watchBand() {
  const probe = document.createElement('div')
  probe.style.cssText = 'position:fixed;visibility:hidden;padding-left:env(safe-area-inset-left);padding-right:env(safe-area-inset-right)'
  document.body.append(probe)
  const measure = () => {
    const { paddingLeft, paddingRight } = getComputedStyle(probe)
    // A phone on its side insets both sides around its notch, where the menu must not go.
    document.documentElement.toggleAttribute('data-band', parseFloat(paddingRight) > 0 && parseFloat(paddingLeft) === 0)
  }
  window.addEventListener('resize', measure)
  measure()
  return () => {
    window.removeEventListener('resize', measure)
    probe.remove()
  }
}
