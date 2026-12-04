import { batch, createMemo, createSignal } from "solid-js";
import type { ActorStories } from "../../../types/index.ts";
import { previousStoryPosition } from "./storyViewerUtils.ts";

export interface StoryViewerPositionProps {
  actorStories: ActorStories[];
  initialActorIndex: number;
  initialStoryIndex?: number;
  onClose: () => void;
}

export function createStoryViewerPosition(props: StoryViewerPositionProps) {
  const [localActorStories, setLocalActorStories] = createSignal(
    props.actorStories,
  );
  const [actorIndex, setActorIndex] = createSignal(props.initialActorIndex);
  const [storyIndex, setStoryIndex] = createSignal(
    props.initialStoryIndex ?? 0,
  );
  const currentActorStories = createMemo(
    () => localActorStories()[actorIndex()],
  );
  const currentStory = createMemo(
    () => currentActorStories()?.stories[storyIndex()],
  );

  const goNext = () => {
    const currentGroup = currentActorStories();
    if (!currentGroup?.stories) return;
    if (storyIndex() < currentGroup.stories.length - 1) {
      setStoryIndex(storyIndex() + 1);
      return;
    }
    if (actorIndex() < localActorStories().length - 1) {
      batch(() => {
        setActorIndex(actorIndex() + 1);
        setStoryIndex(0);
      });
      return;
    }
    props.onClose();
  };

  const goToPreviousStory = () => {
    const previous = previousStoryPosition(
      localActorStories().map((actor) => actor.stories?.length ?? 0),
      actorIndex(),
      storyIndex(),
    );
    if (!previous) return false;
    batch(() => {
      setActorIndex(previous.actorIndex);
      setStoryIndex(previous.storyIndex);
    });
    return true;
  };

  // Preserve a playable position when one of the retained Stories is removed.
  const pruneCurrentStory = () => {
    const ai = actorIndex();
    const si = storyIndex();
    const groupSurvives = localActorStories()[ai].stories.length > 1;
    const groups = localActorStories()
      .map((group, i) =>
        i === ai
          ? { ...group, stories: group.stories.filter((_, j) => j !== si) }
          : group,
      )
      .filter((group) => group.stories.length > 0);

    if (groups.length === 0) {
      props.onClose();
      return;
    }
    batch(() => {
      setLocalActorStories(groups);
      if (groupSurvives) {
        // The next story slid into this index. Clamp when deleting the last.
        setStoryIndex(Math.min(si, groups[ai].stories.length - 1));
      } else {
        setActorIndex(Math.min(ai, groups.length - 1));
        setStoryIndex(0);
      }
    });
  };

  return {
    setLocalActorStories,
    actorIndex,
    storyIndex,
    currentActorStories,
    currentStory,
    goNext,
    goToPreviousStory,
    pruneCurrentStory,
  };
}
