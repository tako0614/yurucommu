import { assertEquals } from "#test/assert";
import { test } from "bun:test";
import { CANVAS_HEIGHT, CANVAS_WIDTH, StoryCanvas } from "./story-canvas.ts";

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
