import { assertEquals } from "#test/assert";
import { test } from "bun:test";
import type { ImageFilter, MediaLayer } from "./story-canvas-model.ts";
import { drawStoryLayers } from "./story-canvas-drawing.ts";

const DEFAULT_FILTER: ImageFilter = {
  brightness: 100,
  contrast: 100,
  saturation: 100,
  blur: 0,
  sepia: 0,
  grayscale: 0,
  hueRotate: 0,
};

function drawnMediaFilter(filter: ImageFilter): string {
  const layer: MediaLayer = {
    id: "media",
    type: "media",
    src: "image.png",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    originalWidth: 100,
    originalHeight: 100,
    rotation: 0,
    opacity: 1,
    zIndex: 1,
    visible: true,
    locked: false,
    filter,
  };
  let appliedFilter = "";
  const context = {
    filter: "",
    clearRect() {},
    save() {},
    translate() {},
    rotate() {},
    drawImage() {
      appliedFilter = this.filter;
    },
    restore() {},
  };
  const image = {} as HTMLImageElement;
  drawStoryLayers(
    context as unknown as CanvasRenderingContext2D,
    [layer],
    new Map([[layer.src, image]]),
  );
  return appliedFilter;
}

test("media drawing uses no CSS filters for default values", () => {
  assertEquals(drawnMediaFilter(DEFAULT_FILTER), "none");
});

test("media drawing applies active filters in stable CSS order", () => {
  assertEquals(
    drawnMediaFilter({
      brightness: 125,
      contrast: 80,
      saturation: 140,
      blur: 2.5,
      sepia: 35,
      grayscale: 60,
      hueRotate: 270,
    }),
    "brightness(125%) contrast(80%) saturate(140%) blur(2.5px) sepia(35%) grayscale(60%) hue-rotate(270deg)",
  );
});

test("media drawing omits default and inactive filter values", () => {
  assertEquals(
    drawnMediaFilter({
      ...DEFAULT_FILTER,
      contrast: 101,
      blur: -1,
      sepia: -1,
      grayscale: -1,
    }),
    "contrast(101%)",
  );
});
