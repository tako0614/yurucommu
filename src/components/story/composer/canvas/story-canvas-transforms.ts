/**
 * Story Canvas Transform Utilities
 *
 * Hit testing, stage event routing, and selection bounds.
 */

import { CANVAS_WIDTH, type Layer } from "./story-canvas-model.ts";

function isInteractiveLayer(layer: Layer): boolean {
  return layer.visible && !layer.locked && layer.type !== "background";
}

// ---------------------------------------------------------------------------
// Hit testing
// ---------------------------------------------------------------------------

/**
 * Check if a point (px, py) is inside a layer, accounting for rotation.
 */
function isPointInLayer(px: number, py: number, layer: Layer): boolean {
  // Transform point to layer's local coordinate system
  const cx = layer.x + layer.width / 2;
  const cy = layer.y + layer.height / 2;

  // Translate point relative to layer center
  const dx = px - cx;
  const dy = py - cy;

  // Rotate point by negative layer rotation
  const angle = (-layer.rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const localX = dx * cos - dy * sin;
  const localY = dx * sin + dy * cos;

  // Check if point is inside layer bounds
  return (
    localX >= -layer.width / 2 &&
    localX <= layer.width / 2 &&
    localY >= -layer.height / 2 &&
    localY <= layer.height / 2
  );
}

/**
 * Find the topmost visible, unlocked, non-background layer at a given point.
 */
export function hitTest(layers: Layer[], x: number, y: number): Layer | null {
  // Check layers from top to bottom (reverse zIndex order)
  const sortedLayers = [...layers]
    .filter(isInteractiveLayer)
    .sort((a, b) => b.zIndex - a.zIndex);

  for (const layer of sortedLayers) {
    if (isPointInLayer(x, y, layer)) {
      return layer;
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Bounding box
// ---------------------------------------------------------------------------

/**
 * Get the four corner positions of a layer in canvas space,
 * accounting for rotation. Useful for rendering resize handles.
 */
export function getLayerCorners(layer: Layer): { x: number; y: number }[] {
  const cx = layer.x + layer.width / 2;
  const cy = layer.y + layer.height / 2;
  const hw = layer.width / 2;
  const hh = layer.height / 2;
  const angle = (layer.rotation * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  const corners = [
    { x: -hw, y: -hh }, // top-left
    { x: hw, y: -hh }, // top-right
    { x: hw, y: hh }, // bottom-right
    { x: -hw, y: hh }, // bottom-left
  ];

  return corners.map((c) => ({
    x: cx + c.x * cos - c.y * sin,
    y: cy + c.x * sin + c.y * cos,
  }));
}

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
    .filter(isInteractiveLayer)
    .some((layer) =>
      layer.type === "drawing"
        ? nearStroke(layer, x, y)
        : isPointInLayer(x, y, layer),
    );
}
