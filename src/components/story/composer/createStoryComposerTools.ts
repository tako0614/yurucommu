import { createMemo, createSignal } from "solid-js";

type ToolPanel = "sticker" | "background";
type ComposerTool = ToolPanel | "draw";

interface StoryComposerToolsOptions {
  isDrawing: () => boolean;
  setMode: (mode: "select" | "draw") => void;
  clearError: () => void;
  focusToolIfOutside: (tool: ComposerTool) => void;
}

export function createStoryComposerTools({
  isDrawing,
  setMode,
  clearError,
  focusToolIfOutside,
}: StoryComposerToolsOptions) {
  const [openPanel, setOpenPanel] = createSignal<ToolPanel | null>(null);
  const stickerOpen = createMemo(() => openPanel() === "sticker");
  const backgroundOpen = createMemo(() => openPanel() === "background");

  const closePanel = (panel: ToolPanel) => {
    setOpenPanel((current) => (current === panel ? null : current));
  };

  const dismissPanel = (panel: ToolPanel) => {
    closePanel(panel);
    focusToolIfOutside(panel);
  };

  const leaveDrawing = () => {
    setMode("select");
    focusToolIfOutside("draw");
  };

  // Escape dismisses the open panel or drawing before it can close the composer.
  const dismissActiveTool = () => {
    const panel = openPanel();
    if (panel) {
      dismissPanel(panel);
      return true;
    }
    if (!isDrawing()) return false;
    leaveDrawing();
    return true;
  };

  const prepareTextTool = () => {
    setOpenPanel(null);
    // Keep the new text layer and toolbar reachable after leaving drawing.
    setMode("select");
  };

  const toggleSticker = () => {
    closePanel("background");
    setOpenPanel((panel) => (panel === "sticker" ? null : "sticker"));
    setMode("select");
  };

  const toggleDraw = () => {
    setOpenPanel(null);
    if (isDrawing()) {
      // A pointer tap can leave focus in the drawing panel that is closing.
      leaveDrawing();
    } else {
      clearError();
      setMode("draw");
    }
  };

  const toggleBackground = () => {
    closePanel("sticker");
    setMode("select");
    setOpenPanel((panel) => (panel === "background" ? null : "background"));
  };

  return {
    stickerOpen,
    backgroundOpen,
    closePanel,
    dismissPanel,
    leaveDrawing,
    dismissActiveTool,
    prepareTextTool,
    toggleSticker,
    toggleDraw,
    toggleBackground,
  };
}
