export function shouldOpenPostFromBodyClick(event: MouseEvent): boolean {
  return !(
    event.defaultPrevented ||
    event.button !== 0 ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey ||
    (event.target instanceof Element && event.target.closest("a, button")) ||
    window.getSelection()?.type === "Range"
  );
}
