import { expect, test } from "bun:test";
import { createSignal } from "solid-js";
import { useVideoTransform } from "./useVideoTransform.ts";

function setup() {
  const [scale, setScale] = createSignal(1);
  const [position, setPosition] = createSignal({ x: 10, y: 20 });
  const [rotation, setRotation] = createSignal(0);
  let enabled = false;
  const interaction = useVideoTransform({
    get enabled() {
      return enabled;
    },
    get scale() {
      return scale();
    },
    get position() {
      return position();
    },
    get rotation() {
      return rotation();
    },
    setScale,
    setPosition,
    setRotation,
  });
  return {
    interaction,
    scale,
    setScale,
    position,
    rotation,
    enable: () => {
      enabled = true;
    },
  };
}

test("video pointer interaction reads enabled at the gesture and releases capture", () => {
  const { interaction, position, enable } = setup();
  const captured: number[] = [];
  const released: number[] = [];
  let stopped = 0;
  const target = {
    setPointerCapture: (id: number) => captured.push(id),
    hasPointerCapture: (id: number) => captured.includes(id),
    releasePointerCapture: (id: number) => released.push(id),
  };
  const event = (x: number, y: number) =>
    ({
      clientX: x,
      clientY: y,
      pointerId: 7,
      currentTarget: target,
      stopPropagation: () => stopped++,
    }) as unknown as Parameters<typeof interaction.handlePointerDown>[0];

  interaction.handlePointerDown(event(3, 4));
  expect(captured).toEqual([]);
  enable();
  interaction.handlePointerDown(event(3, 4));
  interaction.handlePointerMove(event(13, 19));
  expect(position()).toEqual({ x: 20, y: 35 });
  expect(captured).toEqual([7]);
  expect(stopped).toBe(1);
  interaction.handlePointerUp(event(13, 19));
  expect(released).toEqual([7]);
  interaction.handlePointerMove(event(23, 29));
  expect(position()).toEqual({ x: 20, y: 35 });
});

test("video wheel and pinch use the live scale and rotation with bounds", () => {
  const { interaction, scale, setScale, rotation, enable } = setup();
  let stopped = 0;
  const wheel = (deltaY: number) =>
    ({
      deltaY,
      stopPropagation: () => stopped++,
    }) as unknown as Parameters<typeof interaction.handleWheel>[0];
  interaction.handleWheel(wheel(-1));
  expect(scale()).toBe(1);
  enable();
  setScale(3);
  interaction.handleWheel(wheel(-1));
  expect(scale()).toBe(3);
  setScale(0.5);
  interaction.handleWheel(wheel(1));
  expect(scale()).toBe(0.5);
  expect(stopped).toBe(2);

  setScale(1);
  const touch = (secondX: number, secondY: number) =>
    ({
      touches: [
        { clientX: 0, clientY: 0 },
        { clientX: secondX, clientY: secondY },
      ],
      stopPropagation: () => stopped++,
    }) as unknown as Parameters<typeof interaction.handleTouchStart>[0];
  interaction.handleTouchStart(touch(10, 0));
  interaction.handleTouchMove(touch(20, 0));
  expect(scale()).toBe(2);
  interaction.handleTouchMove(touch(0, 10));
  expect(scale()).toBe(1);
  expect(rotation()).toBe(-270);
  interaction.handleTouchEnd(touch(0, 10));
  interaction.handleTouchMove(touch(0, 20));
  expect(rotation()).toBe(-270);
});
