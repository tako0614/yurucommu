import { onCleanup, onMount, Show } from "solid-js";
import type { JSX } from "solid-js";
import { useI18n } from "../../../lib/i18n.tsx";
import type { StoryCanvas } from "./canvas/story-canvas.ts";
import type { InteractionMode } from "./canvas/useCanvasInteraction.ts";
import {
  routesToCanvas,
  stageCanvasPoint,
} from "./canvas/story-canvas-transforms.ts";

interface VideoGestureHandlers {
  handlePointerDown: JSX.EventHandler<HTMLDivElement, PointerEvent>;
  handlePointerMove: JSX.EventHandler<HTMLDivElement, PointerEvent>;
  handlePointerUp: JSX.EventHandler<HTMLDivElement, PointerEvent>;
  handleWheel: JSX.EventHandler<HTMLDivElement, WheelEvent>;
  handleTouchStart: JSX.EventHandler<HTMLDivElement, TouchEvent>;
  handleTouchMove: JSX.EventHandler<HTMLDivElement, TouchEvent>;
  handleTouchEnd: JSX.EventHandler<HTMLDivElement, TouchEvent>;
}

interface StoryComposerCanvasProps {
  // Callback refs: the parent owns these elements (for hit-testing, display
  // scale, and blitting the authoring canvas), so they must be wired back via a
  // setter — passing a bare `let` by value never assigns the parent's binding.
  canvasContainerRef: (el: HTMLDivElement) => void;
  displayCanvasRef: (el: HTMLCanvasElement) => void;
  displayDimensions: { width: number; height: number };
  videoPreview: string | null;
  onVideoRef: (element: HTMLVideoElement) => void;
  videoPosition: { x: number; y: number };
  videoScale: number;
  videoRotation: number;
  storyCanvas: Pick<StoryCanvas, "getLayers" | "hitTest"> | null;
  interactionMode: InteractionMode;
  selectedLayerId: string | null;
  onCanvasPress: () => void;
  onCanvasPointerDown: (e: MouseEvent | TouchEvent) => void;
  onTextDoubleTap: (id: string) => void;
  onCanvasWheel: (e: WheelEvent) => void;
  /** With a video: a press that moves the video clears the selection. */
  onVideoPress: () => void;
  videoGesture: VideoGestureHandlers;
}

export function StoryComposerCanvas(props: StoryComposerCanvasProps) {
  const { t } = useI18n();
  // With a video, the video's gesture layer is what a press lands on (the
  // canvas above it lets presses through), and it used to take every press:
  // placed text, photos and emoji could not be moved, and a drawing stroke
  // moved the video. A press is routed here, in the capture phase before the
  // video's handlers: the mouse or first finger decides, and a second finger
  // follows it (pinching the selected layer, or the video).
  let container: HTMLDivElement | undefined;
  let toCanvas = false;
  let lastTouchAt = 0;
  let lastTapTime = 0;

  const routeToCanvas = (e: PointerEvent) => {
    if (props.interactionMode === "draw") return true;
    return routesToCanvas(
      props.interactionMode,
      props.storyCanvas?.getLayers() ?? null,
      container?.getBoundingClientRect() ?? null,
      e.clientX,
      e.clientY,
    );
  };

  // A browser may follow a touch with mouse events. Ignore that duplicate
  // before it can register as a second tap on text.
  const handleCanvasPointerDown = (e: MouseEvent | TouchEvent) => {
    const touch = "touches" in e;
    if (touch) lastTouchAt = Date.now();
    else if (Date.now() - lastTouchAt < 800) return;
    // Overlays stop propagation before this press reaches the canvas.
    props.onCanvasPress();
    if (touch && e.touches.length > 1) {
      lastTapTime = 0;
      props.onCanvasPointerDown(e);
      return;
    }
    const clientX = touch ? e.touches[0].clientX : e.clientX;
    const clientY = touch ? e.touches[0].clientY : e.clientY;
    const now = Date.now();

    const sc = props.storyCanvas;
    if (sc && container) {
      const { x, y } = stageCanvasPoint(
        clientX,
        clientY,
        container.getBoundingClientRect(),
      );
      const hitLayer = sc.hitTest(x, y);
      if (hitLayer && hitLayer.type === "text") {
        if (now - lastTapTime < 300 && props.selectedLayerId === hitLayer.id) {
          props.onTextDoubleTap(hitLayer.id);
          lastTapTime = 0;
          return;
        }
        lastTapTime = now;
      } else {
        lastTapTime = 0;
      }
    }

    props.onCanvasPointerDown(e);
  };

  onMount(() => {
    const el = container;
    if (!el) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!props.videoPreview) return;
      if (e.isPrimary) toCanvas = routeToCanvas(e);
      if (toCanvas) e.stopPropagation();
    };
    const onPress = (e: MouseEvent | TouchEvent) => {
      if (!props.videoPreview || !toCanvas) return;
      e.stopPropagation();
      handleCanvasPointerDown(e);
    };
    const onWheel = (e: WheelEvent) => {
      if (
        !props.videoPreview ||
        props.interactionMode === "draw" ||
        props.selectedLayerId === null
      )
        return;
      e.stopPropagation();
      props.onCanvasWheel(e);
    };
    el.addEventListener("pointerdown", onPointerDown, true);
    el.addEventListener("mousedown", onPress, true);
    el.addEventListener("touchstart", onPress, {
      capture: true,
      passive: false,
    });
    el.addEventListener("wheel", onWheel, { capture: true, passive: false });
    onCleanup(() => {
      el.removeEventListener("pointerdown", onPointerDown, true);
      el.removeEventListener("mousedown", onPress, true);
      el.removeEventListener("touchstart", onPress, true);
      el.removeEventListener("wheel", onWheel, true);
    });
  });
  return (
    <div
      ref={(el) => {
        container = el;
        props.canvasContainerRef(el);
      }}
      class="absolute inset-0 flex items-center justify-center"
      // Event props are bound once, so the video case is decided per press:
      // a press the capture phase left to the video only clears the
      // selection (the canvas's own hit test would grab the drawing, whose
      // area is the whole canvas, and drag it along with the video).
      onMouseDown={(e) =>
        props.videoPreview ? props.onVideoPress() : handleCanvasPointerDown(e)
      }
      onTouchStart={(e) =>
        props.videoPreview ? props.onVideoPress() : handleCanvasPointerDown(e)
      }
      onWheel={(e) => {
        if (!props.videoPreview) props.onCanvasWheel(e);
      }}
    >
      <Show when={props.videoPreview}>
        {/* Under the canvas (DOM order, no z-index): the canvas draws the
            placed layers over the video, as the posted video has them, and
            the poll / note / link layer stays above both. With z-10 the
            video covered them all while editing. */}
        <div
          class="absolute inset-0 overflow-hidden touch-none"
          onPointerDown={props.videoGesture.handlePointerDown}
          onPointerMove={props.videoGesture.handlePointerMove}
          onPointerUp={props.videoGesture.handlePointerUp}
          onPointerCancel={props.videoGesture.handlePointerUp}
          onWheel={props.videoGesture.handleWheel}
          onTouchStart={props.videoGesture.handleTouchStart}
          onTouchMove={props.videoGesture.handleTouchMove}
          onTouchEnd={props.videoGesture.handleTouchEnd}
        >
          <video
            ref={(element) => props.onVideoRef(element)}
            src={props.videoPreview!}
            class="absolute w-full h-full object-cover origin-center"
            style={{
              transform: `translate(${props.videoPosition.x}px, ${props.videoPosition.y}px) scale(${props.videoScale}) rotate(${props.videoRotation}deg)`,
            }}
            autoplay
            loop
            muted
            playsinline
          />
          <Show
            when={
              props.videoScale === 1 &&
              props.videoPosition.x === 0 &&
              props.videoPosition.y === 0 &&
              props.videoRotation === 0
            }
          >
            <div class="absolute bottom-4 left-1/2 -translate-x-1/2 px-3 py-1.5 bg-black/70 rounded-full pointer-events-none">
              <span class="text-white/80 text-xs">
                {t("story.gestureHint")}
              </span>
            </div>
          </Show>
        </div>
      </Show>

      <canvas
        ref={props.displayCanvasRef}
        width={props.displayDimensions.width}
        height={props.displayDimensions.height}
        class={`w-full h-full object-contain ${
          props.videoPreview ? "absolute inset-0" : ""
        }`}
        style={
          props.videoPreview
            ? { "mix-blend-mode": "normal", "pointer-events": "none" }
            : undefined
        }
      />
    </div>
  );
}
