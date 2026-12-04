import { createMemo, For, Show, type Accessor } from "solid-js";
import { useI18n, type Translate } from "../../../lib/i18n.tsx";
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  type Layer,
} from "./canvas/story-canvas-model.ts";
import type { StoryCanvas } from "./canvas/story-canvas.ts";
import type { InteractionMode } from "./canvas/useCanvasInteraction.ts";
import { useStoryLayerActions } from "./useStoryLayerActions.ts";

interface StoryComposerLayerControlsOptions {
  canvas: Accessor<StoryCanvas | null>;
  renderKey: Accessor<number>;
  interactionState: Accessor<{
    mode: InteractionMode;
    selectedLayerId: string | null;
  }>;
  getSelectedLayer: Accessor<Layer | null>;
  selectLayer: (id: string | null) => void;
  onUpdate: () => void;
  editText: (id: string) => void;
  editingLocked: Accessor<boolean>;
  composerRoot: Accessor<HTMLDivElement | undefined>;
  focusHomeIfOutside: () => void;
  t: Translate;
}

/** Keep the layer order for the composer lifetime, including while drawing. */
export function createStoryComposerLayerControls(
  opts: StoryComposerLayerControlsOptions,
) {
  const layerActions = useStoryLayerActions({
    get storyCanvas() {
      return opts.canvas();
    },
    get selectedLayerId() {
      return opts.interactionState().selectedLayerId;
    },
    selectLayer: opts.selectLayer,
    onUpdate: opts.onUpdate,
  });
  // Stable list of movable canvas layer IDs (text / sticker / media) so the
  // keyboard proxy DOM nodes stay mounted while moving/resizing/rotating.
  const editableLayerIds = createMemo(() => {
    opts.renderKey();
    const sc = opts.canvas();
    if (!sc) return [];
    return sc
      .getLayers()
      .filter(
        (layer) =>
          layer.visible &&
          !layer.locked &&
          (layer.type === "text" ||
            layer.type === "sticker" ||
            layer.type === "media"),
      )
      .sort((a, b) => a.zIndex - b.zIndex)
      .map((layer) => layer.id);
  });
  const canvasLayerById = (id: string): Layer | undefined => {
    opts.renderKey();
    return opts.canvas()?.getLayer(id);
  };
  const canvasLayerAriaLabel = (layer: Layer): string => {
    const base =
      layer.type === "text"
        ? layer.content.trim()
          ? `${opts.t("story.layerText")}: ${layer.content.trim().slice(0, 40)}`
          : opts.t("story.layerText")
        : layer.type === "sticker"
          ? `${opts.t("story.layerSticker")}: ${layer.src}`
          : opts.t("story.layerImage");
    return `${base} — ${opts.t("story.layerKeyboardHint")}`;
  };
  const deleteCanvasLayerAndFocus = (layerId?: string) => {
    const id = layerId ?? opts.interactionState().selectedLayerId;
    if (!id) return;
    const ids = editableLayerIds();
    const idx = ids.indexOf(id);
    const nextId = ids[idx + 1] ?? ids[idx - 1] ?? null;
    layerActions.handleDeleteLayer(id);
    queueMicrotask(() => {
      if (nextId) {
        const nextProxy = opts
          .composerRoot()
          ?.querySelector<HTMLElement>(
            `[data-canvas-layer-id="${CSS.escape(nextId)}"]`,
          );
        if (nextProxy) {
          nextProxy.focus();
          return;
        }
      }
      opts.focusHomeIfOutside();
    });
  };
  const reorderSelectedLayerPreservingFocus = (action: () => void) => {
    const active = document.activeElement as HTMLElement | null;
    action();
    if (active && opts.composerRoot()?.contains(active)) {
      queueMicrotask(() => {
        if (active.isConnected && document.activeElement !== active) {
          active.focus();
        }
      });
    }
  };
  const layerKeyboard = {
    editingLocked: () => opts.editingLocked(),
    editText: (id: string) => opts.editText(id),
    deleteLayer: deleteCanvasLayerAndFocus,
  };

  const enlarge = () => layerActions.handleResizeLayer(1.1);
  const shrink = () => layerActions.handleResizeLayer(1 / 1.1);
  const rotate = () => layerActions.handleRotateLayer(15);

  const bringToFrontPreservingFocus = () =>
    reorderSelectedLayerPreservingFocus(layerActions.handleBringToFront);
  const sendToBackPreservingFocus = () =>
    reorderSelectedLayerPreservingFocus(layerActions.handleSendToBack);

  function StoryComposerSelectionToolbar(props: {
    selectedLayer: Layer | null;
    proxyLayerId?: string;
  }) {
    const { t } = useI18n();
    return (
      <Show
        when={props.selectedLayer && props.selectedLayer.type !== "background"}
      >
        <div
          role="toolbar"
          aria-label={t("story.layerControls")}
          aria-orientation="vertical"
          class="pointer-events-auto absolute top-1/2 left-4 z-10 -translate-y-1/2 flex max-h-[calc(100%-12rem)] flex-col gap-1 overflow-y-auto scrollbar-hide bg-black/70 backdrop-blur-sm rounded-2xl p-1.5 shadow-lg"
        >
          <Show when={props.selectedLayer!.type === "text"}>
            <button
              type="button"
              onClick={() => opts.editText(props.selectedLayer!.id)}
              aria-label={t("common.edit")}
              title={t("common.edit")}
              class="flex h-11 w-11 shrink-0 items-center justify-center text-white hover:bg-white/20 rounded-xl transition-colors"
            >
              <svg
                class="w-5 h-5"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width={2}
                  d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"
                />
              </svg>
            </button>
          </Show>
          <button
            type="button"
            onClick={enlarge}
            aria-label={t("story.enlarge")}
            title={t("story.enlarge")}
            class="flex h-11 w-11 shrink-0 items-center justify-center text-white hover:bg-white/20 rounded-xl transition-colors"
          >
            <svg
              class="w-5 h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width={2}
                d="M12 5v14m7-7H5"
              />
            </svg>
          </button>
          <button
            type="button"
            onClick={shrink}
            aria-label={t("story.shrink")}
            title={t("story.shrink")}
            class="flex h-11 w-11 shrink-0 items-center justify-center text-white hover:bg-white/20 rounded-xl transition-colors"
          >
            <svg
              class="w-5 h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width={2}
                d="M19 12H5"
              />
            </svg>
          </button>
          <button
            type="button"
            onClick={rotate}
            aria-label={t("story.rotate")}
            title={t("story.rotate")}
            class="flex h-11 w-11 shrink-0 items-center justify-center text-white hover:bg-white/20 rounded-xl transition-colors"
          >
            <svg
              class="w-5 h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width={2}
                d="M4 4v5h5M20 20v-5h-5M5.64 17.36A9 9 0 0019.07 15M18.36 6.64A9 9 0 004.93 9"
              />
            </svg>
          </button>
          <button
            type="button"
            onClick={
              props.proxyLayerId === undefined
                ? layerActions.handleBringToFront
                : bringToFrontPreservingFocus
            }
            aria-label={t("story.toFront")}
            title={t("story.toFront")}
            class="flex h-11 w-11 shrink-0 items-center justify-center text-white hover:bg-white/20 rounded-xl transition-colors"
          >
            <svg
              class="w-5 h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width={2}
                d="M5 15l7-7 7 7"
              />
            </svg>
          </button>
          <button
            type="button"
            onClick={
              props.proxyLayerId === undefined
                ? layerActions.handleSendToBack
                : sendToBackPreservingFocus
            }
            aria-label={t("story.toBack")}
            title={t("story.toBack")}
            class="flex h-11 w-11 shrink-0 items-center justify-center text-white hover:bg-white/20 rounded-xl transition-colors"
          >
            <svg
              class="w-5 h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width={2}
                d="M19 9l-7 7-7-7"
              />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => deleteCanvasLayerAndFocus(props.proxyLayerId)}
            aria-label={t("common.delete")}
            title={t("common.delete")}
            class="flex h-11 w-11 shrink-0 items-center justify-center text-red-400 hover:bg-red-500/20 rounded-xl transition-colors"
          >
            <svg
              class="w-5 h-5"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width={2}
                d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
              />
            </svg>
          </button>
        </div>
      </Show>
    );
  }

  return function StoryComposerLayerControls() {
    /* Keyboard-only proxies for canvas layers (text / sticker / photo).
        pointer-events-none leaves pointer/touch/video/pinch gestures on
        the canvas below completely unchanged while giving keyboard users
        full focus, move (Arrow), resize (+/-), rotate ([/]), edit (Enter)
        and delete (Delete/Backspace) control. The selection toolbar mounts
        immediately after the selected layer proxy so keyboard Tab enters
        the layer's toolbar before advancing to the next layer or overlay. */
    return (
      <Show when={opts.interactionState().mode !== "draw"}>
        <div class="pointer-events-none absolute inset-0">
          <For each={editableLayerIds()}>
            {(id) => {
              const layer = () => canvasLayerById(id);
              const isSelected = () =>
                opts.interactionState().selectedLayerId === id;
              return (
                <Show when={layer()}>
                  {(current) => (
                    <>
                      <div
                        data-canvas-layer-id={id}
                        role="group"
                        tabindex={opts.editingLocked() ? -1 : 0}
                        aria-label={canvasLayerAriaLabel(current())}
                        class="pointer-events-none absolute z-[5] rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                        style={{
                          left: `${(current().x / CANVAS_WIDTH) * 100}%`,
                          top: `${(current().y / CANVAS_HEIGHT) * 100}%`,
                          width: `${(current().width / CANVAS_WIDTH) * 100}%`,
                          height: `${(current().height / CANVAS_HEIGHT) * 100}%`,
                          transform: `rotate(${current().rotation}deg)`,
                        }}
                        onFocus={() => {
                          if (opts.editingLocked()) return;
                          opts.selectLayer(id);
                        }}
                        onKeyDown={(e) =>
                          layerActions.handleLayerKeyDown(
                            e,
                            current(),
                            layerKeyboard,
                          )
                        }
                      />
                      <Show when={isSelected()}>
                        <StoryComposerSelectionToolbar
                          selectedLayer={current()}
                          proxyLayerId={id}
                        />
                      </Show>
                    </>
                  )}
                </Show>
              );
            }}
          </For>
          <Show when={opts.getSelectedLayer()?.type === "drawing"}>
            <StoryComposerSelectionToolbar
              selectedLayer={opts.getSelectedLayer()}
            />
          </Show>
        </div>
      </Show>
    );
  };
}
