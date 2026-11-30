import { assertEquals } from "#test/assert";
import { expect, expectTypeOf, test } from "bun:test";
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  type DrawingLayer,
  type TextLayer,
} from "./story-canvas-model.ts";
import { StoryCanvas } from "./story-canvas.ts";

test("StoryCanvas renders the background and hit-tests an added layer", async () => {
  const calls: unknown[][] = [];
  const context = {
    clearRect: (...args: unknown[]) => calls.push(["clear", ...args]),
    fillRect: (...args: unknown[]) => calls.push(["fill", ...args]),
    fillStyle: "",
  };
  const canvas = {
    getContext: () => context,
  } as unknown as HTMLCanvasElement;
  const story = new StoryCanvas(canvas);

  story.setBackground({ type: "solid", color: "#123456" });
  await story.render();

  assertEquals(canvas.width, CANVAS_WIDTH);
  assertEquals(canvas.height, CANVAS_HEIGHT);
  assertEquals(calls, [
    ["clear", 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT],
    ["fill", 0, 0, CANVAS_WIDTH, CANVAS_HEIGHT],
  ]);
  assertEquals(context.fillStyle, "#123456");

  const sticker = story.addLayer(story.createStickerLayer("⭐", true));
  assertEquals(story.hitTest(sticker.x + 75, sticker.y + 75)?.id, sticker.id);
});

test("StoryCanvas renders only visible layers in z-index order", async () => {
  const calls: string[] = [];
  const context = {
    clearRect: () => calls.push("clear"),
    fillRect: () => calls.push("background"),
    fillText: (text: string) => calls.push(text),
    save() {},
    translate() {},
    rotate() {},
    restore() {},
  };
  const canvas = { getContext: () => context } as unknown as HTMLCanvasElement;
  const story = new StoryCanvas(canvas);
  const first = story.addLayer(story.createStickerLayer("first", true));
  story.addLayer(story.createStickerLayer("second", true));
  story.addLayer({
    ...story.createStickerLayer("hidden", true),
    visible: false,
  });
  story.bringToFront(first.id);

  await story.render();

  assertEquals(calls, ["clear", "background", "second", "first"]);
});

test("StoryCanvas snapshots rendered pixels independently and reports a missing copy context", () => {
  let sourcePixels = 7;
  let capturedPixels = -1;
  let draws = 0;
  let renders = 0;
  const source = {
    getContext: () => ({ clearRect: () => renders++ }),
  } as unknown as HTMLCanvasElement;
  const story = new StoryCanvas(source);
  const copy = {
    width: 0,
    height: 0,
    getContext: () => ({
      drawImage: (image: HTMLCanvasElement, x: number, y: number) => {
        expect(image).toBe(source);
        expect([x, y]).toEqual([0, 0]);
        capturedPixels = sourcePixels;
        draws++;
      },
    }),
  } as unknown as HTMLCanvasElement;
  const originalDocument = Object.getOwnPropertyDescriptor(
    globalThis,
    "document",
  );
  let nextCopy: HTMLCanvasElement = copy;
  const created: string[] = [];
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      createElement: (tag: string) => {
        created.push(tag);
        return nextCopy;
      },
    },
  });
  try {
    expect(story.snapshotRenderedCanvas()).toBe(copy);
    expect([copy.width, copy.height]).toEqual([source.width, source.height]);
    expect(created).toEqual(["canvas"]);
    expect(draws).toBe(1);
    sourcePixels = 9;
    expect(capturedPixels).toBe(7);
    expect(renders).toBe(0);

    nextCopy = {
      getContext: () => null,
    } as unknown as HTMLCanvasElement;
    expect(() => story.snapshotRenderedCanvas()).toThrow(
      "Failed to capture story canvas",
    );
    expect(created).toEqual(["canvas", "canvas"]);
    expect(renders).toBe(0);
  } finally {
    if (originalDocument)
      Object.defineProperty(globalThis, "document", originalDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});

test("StoryCanvas layer writes require the fields for their variant", () => {
  type NewLayer = Parameters<StoryCanvas["addLayer"]>[0];
  type LayerChanges = Parameters<StoryCanvas["updateLayer"]>[1];
  type TextChanges = Parameters<StoryCanvas["updateTextLayer"]>[1];

  expectTypeOf<TextLayer>().toExtend<NewLayer>();
  expectTypeOf<Omit<TextLayer, "content">>().not.toExtend<NewLayer>();
  expectTypeOf<Omit<DrawingLayer, "paths">>().not.toExtend<NewLayer>();
  expectTypeOf<{ x: number; type: "drawing" }>().not.toExtend<LayerChanges>();
  expectTypeOf<{ x: number; id: string }>().not.toExtend<LayerChanges>();
  expectTypeOf<TextChanges & { type: "drawing" }>().toBeNever();
});

test("StoryCanvas applies shared transforms and edits text or paths only on the matching layer", () => {
  const canvas = { getContext: () => ({}) } as unknown as HTMLCanvasElement;
  const story = new StoryCanvas(canvas);
  const text = story.createTextLayer("before");
  const drawing = story.createDrawingLayer();
  const paths = [
    { points: [{ x: 4, y: 5 }], color: "#ffffff", width: 8, opacity: 1 },
  ];
  story.addLayer(text);
  story.addLayer(drawing);

  const movement = { x: 42, content: "ignored" };
  const textEdit = {
    content: "after",
    fontFamily: text.fontFamily,
    fontSize: text.fontSize,
    fontWeight: text.fontWeight,
    fontStyle: text.fontStyle,
    color: text.color,
    textAlign: text.textAlign,
  };
  story.updateTextLayer(text.id, textEdit);
  story.updateLayer(text.id, movement);
  story.setDrawingPaths(drawing.id, paths);
  story.updateTextLayer(drawing.id, textEdit);
  story.setDrawingPaths(text.id, []);
  story.updateLayer("missing", { x: 0 });

  assertEquals(story.getLayer(text.id), {
    ...text,
    x: 42,
    zIndex: 1,
    content: "after",
    backgroundColor: undefined,
    stroke: undefined,
  });
  assertEquals(story.getLayer(drawing.id), {
    ...drawing,
    zIndex: 2,
    paths,
  });
  assertEquals(story.getLayer("missing"), undefined);
});
