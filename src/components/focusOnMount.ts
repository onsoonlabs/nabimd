/** A stable ref callback so rerenders leave the user's focus alone. */
export function focusOnMount(element: HTMLElement | null) {
  if (element && element !== document.activeElement) element.focus()
}
