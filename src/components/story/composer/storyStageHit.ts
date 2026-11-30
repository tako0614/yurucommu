import { CANVAS_WIDTH, type Layer } from "../../../lib/story-canvas-model.ts";
import { isPointInLayer } from "../../../lib/story-canvas-transforms.ts";

type StageRect = Pick<DOMRect, "left" | "top" | "width">;

// The stage uses its width for both axes, matching the 9:16 canvas mapping.
export function stageCanvasPoint(
  clientX: number,
  clientY: number,
  rect: StageRect,
) {
  const scale = CANVAS_WIDTH / rect.width;
  return {
    x: (clientX - rect.left) * scale,
    y: (clientY - rect.top) * scale,
  };
}

function nearStroke(
  layer: Extract<Layer, { type: "drawing" }>,
  x: number,
  y: number,
) {
  const px = x - layer.x;
  const py = y - layer.y;
  return layer.paths.some((path) => {
    // A click without a move stores one point, which is never drawn.
    if (path.points.length < 2) return false;
    const reach = path.width / 2 + 24;
    return path.points.some((point, i) => {
      const prev = path.points[i - 1] ?? point;
      const dx = point.x - prev.x;
      const dy = point.y - prev.y;
      const lengthSq = dx * dx + dy * dy;
      const t = lengthSq
        ? Math.max(
            0,
            Math.min(1, ((px - prev.x) * dx + (py - prev.y) * dy) / lengthSq),
          )
        : 0;
      return (
        Math.hypot(px - (prev.x + t * dx), py - (prev.y + t * dy)) <= reach
      );
    });
  });
}

export function routesToCanvas(
  mode: "select" | "draw",
  layers: Layer[] | null,
  rect: StageRect | null,
  clientX: number,
  clientY: number,
): boolean {
  if (mode === "draw") return true;
  if (!layers || !rect) return false;
  const { x, y } = stageCanvasPoint(clientX, clientY, rect);
  return layers
    .filter(
      (layer) => layer.visible && !layer.locked && layer.type !== "background",
    )
    .some((layer) =>
      layer.type === "drawing"
        ? nearStroke(layer, x, y)
        : isPointInLayer(x, y, layer),
    );
}
