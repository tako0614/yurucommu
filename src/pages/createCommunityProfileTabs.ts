import { createSignal, type Accessor } from "solid-js";

export type CommunityProfileTab = "about" | "members" | "settings";
type ContentTab = Exclude<CommunityProfileTab, "settings">;

interface CommunityProfileTabsOptions {
  isSettingsDirty: Accessor<boolean>;
  discardSettings: () => void;
  goBack: () => void;
  focusTab: (tab: ContentTab) => void;
}

export function createCommunityProfileTabs({
  isSettingsDirty,
  discardSettings,
  goBack,
  focusTab,
}: CommunityProfileTabsOptions) {
  const [activeTab, setActiveTab] = createSignal<CommunityProfileTab>("about");
  const [pendingExit, setPendingExit] = createSignal<
    ContentTab | "back" | null
  >(null);
  const needsDiscardConfirmation = () =>
    activeTab() === "settings" && isSettingsDirty();

  const requestTabChange = (next: CommunityProfileTab) => {
    if (next === activeTab()) return;
    if (needsDiscardConfirmation()) {
      if (next !== "settings") setPendingExit(next);
      return;
    }
    setActiveTab(next);
  };

  const requestBack = () => {
    if (needsDiscardConfirmation()) {
      setPendingExit("back");
      return;
    }
    goBack();
  };

  const confirmLeaveSettings = () => {
    const target = pendingExit();
    setPendingExit(null);
    discardSettings();
    if (target === "back") {
      goBack();
    } else if (target) {
      setActiveTab(target);
      queueMicrotask(() => focusTab(target));
    }
  };

  return {
    activeTab,
    needsDiscardConfirmation,
    requestTabChange,
    requestBack,
    discardConfirmationOpen: () => pendingExit() !== null,
    confirmLeaveSettings,
    cancelLeaveSettings: () => setPendingExit(null),
    resetForRouteChange: () => {
      setActiveTab("about");
      setPendingExit(null);
    },
  };
}
