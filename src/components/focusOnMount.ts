/** A stable ref callback so rerenders leave the user's focus alone. */
export function focusOnMount(element: HTMLElement | null) {
  if (element && element !== document.activeElement) element.focus()
}

// The header survives navigation. Returning to the same control later is a
// new focus choice, even if the requested screen is still loading.
const navigationTriggers = new WeakSet<Element>()

export function rememberNavigationFocus(trigger: HTMLElement | null) {
  if (!trigger || trigger !== document.activeElement) return
  navigationTriggers.add(trigger)
  trigger.addEventListener("blur", () => navigationTriggers.delete(trigger), { once: true })
}

export function canTakeScreenFocus(target: HTMLElement) {
  const active = document.activeElement
  if (!active?.isConnected || active === document.body) return true
  if (active.closest('dialog[open], [role="dialog"]')) return false
  if (target.closest("main")?.contains(active)) return true
  // Reopening the mobile menu can leave focus on the same button.
  return navigationTriggers.has(active) && active.getAttribute("aria-expanded") !== "true"
}
