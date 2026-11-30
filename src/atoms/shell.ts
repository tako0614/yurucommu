import { atom } from "jotai/vanilla";

// App-shell UI state that is global (not timeline-local) so any route can drive
// it. The AppMenu (account switcher / settings / bookmarks / language / logout
// / discover) and the post composer are mounted once in AppLayout, so their
// open state lives here rather than inside a single page.

// Whether the AppMenu drawer is open. Opened by the mobile header trigger and
// the desktop Sidebar account block.
export const appMenuOpenAtom = atom(false);

// Whether the global "create a community" composer (CreateScopeModal) is open.
// Lives at shell level so the desktop Sidebar, the composer's scope switcher and
// the first-feed empty state can all open the same layout-mounted modal instead
// of each owning a private copy.
export const createScopeOpenAtom = atom(false);

export const showPostModalAtom = atom(false);

// The shell mounts one ScopeSwitcherSheet for the home filter controls.
export const showScopeSwitcherAtom = atom(false);

const mountedConversationCountAtom = atom(0);

// Only the DM route's rendered conversation occupies the shell's bottom edge.
export const conversationOnScreenAtom = atom(
  (get) => get(mountedConversationCountAtom) > 0,
);

export const changeMountedConversationCountAtom = atom(
  null,
  (get, set, change: 1 | -1) =>
    set(
      mountedConversationCountAtom,
      Math.max(0, get(mountedConversationCountAtom) + change),
    ),
);

const mountedBackHeaderCountAtom = atom(0);

export const backHeaderOnScreenAtom = atom(
  (get) => get(mountedBackHeaderCountAtom) > 0,
);

export const changeMountedBackHeaderCountAtom = atom(
  null,
  (get, set, change: 1 | -1) =>
    set(
      mountedBackHeaderCountAtom,
      Math.max(0, get(mountedBackHeaderCountAtom) + change),
    ),
);

const mountedComposeAsideCountAtom = atom(0);

export const composeAsideOnScreenAtom = atom(
  (get) => get(mountedComposeAsideCountAtom) > 0,
);

export const changeMountedComposeAsideCountAtom = atom(
  null,
  (get, set, change: 1 | -1) =>
    set(
      mountedComposeAsideCountAtom,
      Math.max(0, get(mountedComposeAsideCountAtom) + change),
    ),
);
