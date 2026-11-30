import { assertEquals } from "#test/assert";
import { test } from "bun:test";
import type { Layer } from "./story-canvas-model.ts";
import { routesToCanvas, stageCanvasPoint } from "./story-canvas-transforms.ts";

const rect = { left: 20, top: 30, width: 540 };

function media(overrides: Partial<Layer> = {}): Layer {
  return {
    id: "photo",
    type: "media",
    x: 100,
    y: 100,
    width: 100,
    height: 50,
    rotation: 90,
    opacity: 1,
    zIndex: 1,
    visible: true,
    locked: false,
    src: "image.png",
    originalWidth: 100,
    originalHeight: 50,
    ...overrides,
  } as Layer;
}

function drawing(points: { x: number; y: number }[]): Layer {
  return {
    id: "stroke",
    type: "drawing",
    x: 100,
    y: 100,
    width: 500,
    height: 500,
    rotation: 0,
    opacity: 1,
    zIndex: 1,
    visible: true,
    locked: false,
    paths: [{ points, width: 8, color: "#fff", opacity: 1 }],
  } as Layer;
}

test("stage coordinates use container width for both axes", () => {
  assertEquals(stageCanvasPoint(95, 115, rect), { x: 150, y: 170 });
});

test("draw mode keeps the canvas route before stage or canvas initialization", () => {
  assertEquals(routesToCanvas("draw", null, null, 0, 0), true);
  assertEquals(routesToCanvas("select", null, rect, 0, 0), false);
  assertEquals(routesToCanvas("select", [media()], null, 0, 0), false);
});

test("select mode routes only visible unlocked layer hits, including rotation", () => {
  assertEquals(routesToCanvas("select", [media()], rect, 95, 115), true);
  assertEquals(routesToCanvas("select", [media()], rect, 117.5, 92.5), false);
  assertEquals(
    routesToCanvas("select", [media({ visible: false })], rect, 95, 115),
    false,
  );
  assertEquals(
    routesToCanvas("select", [media({ locked: true })], rect, 95, 115),
    false,
  );
  assertEquals(
    routesToCanvas("select", [media({ type: "background" })], rect, 95, 115),
    false,
  );
});

test("drawing routes near a visible segment, not its whole canvas-sized area", () => {
  const layer = drawing([
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ]);
  assertEquals(routesToCanvas("select", [layer], rect, 95, 80), true);
  assertEquals(routesToCanvas("select", [layer], rect, 95, 120), false);
  assertEquals(
    routesToCanvas("select", [drawing([{ x: 0, y: 0 }])], rect, 95, 80),
    false,
  );
});
