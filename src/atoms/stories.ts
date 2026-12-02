import { atom, type createStore } from "jotai/vanilla";
import type { ActorStories } from "../types/index.ts";
import { fetchStories } from "../lib/api.ts";
import { authSessionEpochAtom, logoutBusyAtom } from "./auth.ts";
import { tAtom } from "../i18n/state.ts";
import { scopeQueryAtom } from "./scope.ts";
import {
  observedIdentityMarkerAtom,
  identityScopedAtom,
} from "./identity-scoped-state.ts";

export const actorStoriesAtom = identityScopedAtom<ActorStories[]>([]);
export const storiesLoadingAtom = identityScopedAtom(true);
export const storiesErrorAtom = identityScopedAtom<string | null>(null);
const storiesLoadGenerationAtom = atom(0);
export const showStoryViewerAtom = identityScopedAtom(false);
export const storyViewerActorIndexAtom = identityScopedAtom(0);
export const showStoryComposerAtom = atom(false);

export const loadStoriesAtom = atom(null, async (get, set) => {
  const marker = get(observedIdentityMarkerAtom);
  const epoch = get(authSessionEpochAtom);
  const current = () =>
    marker === get(observedIdentityMarkerAtom) &&
    epoch === get(authSessionEpochAtom) &&
    !get(logoutBusyAtom);
  const gen = get(storiesLoadGenerationAtom) + 1;
  set(storiesLoadGenerationAtom, gen);
  set(storiesErrorAtom, null);
  try {
    // Filter the StoryBar by the inhabited scope: personal observes self +
    // followed (no community param); a community scope passes its ap_id so the
    // backend returns only that community's members' stories (member-gated).
    const scope = get(scopeQueryAtom);
    const data = await fetchStories(scope?.community);
    if (gen !== get(storiesLoadGenerationAtom) || !current()) return;
    set(actorStoriesAtom, data);
  } catch (e) {
    if (gen !== get(storiesLoadGenerationAtom) || !current()) return;
    console.error("Failed to load stories:", e);
    set(storiesErrorAtom, get(tAtom)("story.loadFailed"));
  } finally {
    if (
      gen === get(storiesLoadGenerationAtom) &&
      marker === get(observedIdentityMarkerAtom)
    ) {
      if (!current()) set(storiesErrorAtom, get(tAtom)("story.loadFailed"));
      set(storiesLoadingAtom, false);
    }
  }
});

export function reloadStoriesForScopeChange(
  store: ReturnType<typeof createStore>,
) {
  // Publish the empty rows and loading state separately, before the fetch.
  store.set(actorStoriesAtom, []);
  store.set(storiesLoadingAtom, true);
  return store.set(loadStoriesAtom);
}
