/**
 * Drawing Panel for Story Editor
 *
 * Controls drawing tool properties: color, brush width, and opacity.
 */

import { ColorPicker } from "./ColorPicker.tsx";
import { useI18n } from "../../lib/i18n.tsx";
import type { DrawingSettings } from "./composer/canvas/useCanvasInteraction.ts";

interface DrawingPanelProps {
  settings: DrawingSettings;
  onSettingsChange: (next: DrawingSettings) => void;
  onClear: () => void;
  onUndo: () => void;
  onDone: () => void;
}

// Compact, so it can dock below the drawing instead of over it: the actions
// share the title row, the two sliders share a row, and the brush preview sits
// beside them instead of in a box of its own. Where the stage is too narrow
// for the preview (a 320px phone, a phone on its side), the sliders keep the
// room, and a label that still does not fit wraps at its space rather than
// cutting off the value.
export function DrawingPanel(props: DrawingPanelProps) {
  const { t } = useI18n();
  const updateSettings = (change: Partial<DrawingSettings>) =>
    props.onSettingsChange({ ...props.settings, ...change });
  const thickness = () =>
    t("story.thickness").replace("{value}", String(props.settings.width));
  const opacity = () =>
    t("story.opacity").replace(
      "{value}",
      String(Math.round(props.settings.opacity * 100)),
    );
  return (
    <div class="@container space-y-3">
      <div class="flex flex-wrap items-center gap-2">
        <h2 class="mr-auto font-medium text-white">{t("story.drawing")}</h2>
        <button
          type="button"
          onClick={props.onUndo}
          class="rounded-lg bg-neutral-800 px-3 py-1.5 text-sm text-white transition-colors hover:bg-neutral-700"
        >
          {t("story.undo")}
        </button>
        <button
          type="button"
          onClick={props.onClear}
          class="rounded-lg bg-red-500/20 px-3 py-1.5 text-sm text-red-400 transition-colors hover:bg-red-500/30"
        >
          {t("story.clear")}
        </button>
        <button
          type="button"
          onClick={props.onDone}
          class="rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-black hover:bg-white/90"
        >
          {t("story.done")}
        </button>
      </div>

      <div data-panel-start>
        <ColorPicker
          color={props.settings.color}
          onChange={(color) => updateSettings({ color })}
        />
      </div>

      <div class="flex items-center gap-3">
        <div class="grid min-w-0 flex-1 grid-cols-2 gap-3">
          <label class="min-w-0 text-sm text-neutral-400">
            <span class="block break-keep">{thickness()}</span>
            <input
              type="range"
              min="2"
              max="50"
              value={props.settings.width}
              onInput={(e) =>
                updateSettings({ width: parseInt(e.currentTarget.value) })
              }
              class="mt-1 w-full accent-blue-500"
            />
          </label>
          <label class="min-w-0 text-sm text-neutral-400">
            <span class="block break-keep">{opacity()}</span>
            <input
              type="range"
              min="10"
              max="100"
              value={props.settings.opacity * 100}
              onInput={(e) =>
                updateSettings({
                  opacity: parseInt(e.currentTarget.value) / 100,
                })
              }
              class="mt-1 w-full accent-blue-500"
            />
          </label>
        </div>
        {/* Brush preview, at its real size (up to the 50px maximum). */}
        <div
          aria-hidden="true"
          class="hidden size-13 shrink-0 items-center justify-center rounded-lg bg-neutral-800 @[20rem]:flex"
        >
          <div
            class="rounded-full"
            style={{
              width: `${props.settings.width}px`,
              height: `${props.settings.width}px`,
              "background-color": props.settings.color,
              opacity: props.settings.opacity,
            }}
          />
        </div>
      </div>
    </div>
  );
}
