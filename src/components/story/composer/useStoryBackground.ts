import { createEffect, createSignal } from "solid-js";
import type { BackgroundFill } from "./canvas/story-canvas-model.ts";
import type { StoryCanvas } from "./canvas/story-canvas.ts";

interface StoryBackgroundOptions {
  storyCanvas: StoryCanvas | null;
  /** A video is the background: the canvas stays transparent over it. */
  keepTransparent: boolean;
  onUpdate: () => void;
}

export function useStoryBackground(opts: StoryBackgroundOptions) {
  const [fillType, setFillType] = createSignal<"solid" | "gradient">(
    "gradient",
  );
  const [solidColor, setSolidColor] = createSignal("#000000");
  const [gradientColors, setGradientColors] = createSignal([
    "#667eea",
    "#764ba2",
  ]);
  const [gradientAngle, setGradientAngle] = createSignal(135);

  const setSolid = (color: string) => {
    setFillType("solid");
    setSolidColor(color);
  };
  const setGradient = (colors: string[], angle: number) => {
    setFillType("gradient");
    setGradientColors(colors);
    setGradientAngle(angle);
  };

  const gradientFill = (): BackgroundFill => ({
    type: "gradient",
    colors: gradientColors(),
    angle: gradientAngle(),
  });
  const seedCanvas = (canvas: StoryCanvas) =>
    canvas.setBackground(gradientFill());

  createEffect(() => {
    if (!opts.storyCanvas) return;
    // A colour here would be drawn over the video in the posted story (the
    // canvas is composited on top), hiding it.
    if (opts.keepTransparent) return;

    const fill: BackgroundFill =
      fillType() === "solid"
        ? { type: "solid", color: solidColor() }
        : gradientFill();
    opts.storyCanvas.setBackground(fill);
    opts.onUpdate();
  });

  return {
    fillType,
    solidColor,
    gradientColors,
    gradientAngle,
    setFillType,
    setSolid,
    setGradient,
    seedCanvas,
  };
}
