import { createSignal, onCleanup, onMount } from "solid-js";
import { useSetAtom } from "solid-jotai";
import { changeMountedBackHeaderCountAtom } from "../../atoms/shell.ts";

/**
 * Which shell chrome a phone screen needs.
 *
 * Screens with their own top bar and back button (a post, someone's profile,
 * a community, the friends list, an open conversation) do not get the shell's
 * avatar bar: stacked above their header it pushed back to a second row and
 * put the menu where back belongs.
 */
export function hasOwnBackHeader(pathname: string): boolean {
  return (
    pathname.startsWith("/post/") ||
    /^\/profile\/.+/.test(pathname) ||
    /^\/groups\/[^/]+\/?$/.test(pathname) ||
    // The router also matches these with one trailing slash.
    /^\/friends(\/list)?\/?$/.test(pathname)
  );
}

/** Render from a route branch whose back header is not determined by its URL. */
export function BackHeaderPresence() {
  const changeCount = useSetAtom(changeMountedBackHeaderCountAtom);
  onMount(() => changeCount(1));
  onCleanup(() => changeCount(-1));
  return null;
}

// The router stamps each history entry with its depth (history.state._depth,
// @solidjs/router). Where the app's own entries start lets a back button go
// back only to a page of this app: a profile opened straight from a link has
// nothing behind it here, and navigate(-1) would leave the app.
let startDepth: number | null = null;
const depthNow = (): number | null => {
  const depth = (window.history.state as { _depth?: unknown } | null)?._depth;
  return typeof depth === "number" ? depth : null;
};

/** Call once from the app shell. */
export function rememberHistoryStart(): void {
  if (startDepth === null) startDepth = depthNow();
}

/** True when the previous history entry is a page of this app. */
export function canGoBackInApp(): boolean {
  const depth = depthNow();
  return startDepth !== null && depth !== null && depth > startDepth;
}

// How many forms that keep their page's URL are mounted where the compose
// button would sit over their controls (a community's settings tab, its
// members tab for a manager). BottomNav leaves the button out meanwhile, as it
// does on /settings.
const [composeAside, setComposeAside] = createSignal(0);

/** True while such a form is on screen. */
export const composeAsideOnScreen = () => composeAside() > 0;

/** Call from such a form. */
export function markComposeAside(): void {
  onMount(() => setComposeAside((n) => n + 1));
  onCleanup(() => setComposeAside((n) => Math.max(0, n - 1)));
}
