/**
 * Use as a ref. For screens that replace whatever had focus, usually the game
 * itself: without it, the keyboard would still be playing behind the menu.
 */
export function focusOnMount(element: HTMLElement | null) {
  element?.focus();
}
