import { drawStoryLayers } from "./story-canvas-drawing.ts";
import {
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  FONTS,
  type BackgroundFill,
  type BackgroundLayer,
  type BaseLayer,
  type DrawingLayer,
  type DrawingPath,
  type Layer,
  type MediaLayer,
  type StickerLayer,
  type TextLayer,
} from "./story-canvas-model.ts";
import { hitTest } from "./story-canvas-transforms.ts";

// Generate unique ID
function generateLayerId(): string {
  return `layer_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
}

type NewLayer = {
  [Variant in Layer as Variant["type"]]: Omit<Variant, "id" | "zIndex">;
}[Layer["type"]] & { id?: string };

type ImmutableLayerFields = { id?: never; type?: never };
type LayerChanges = Partial<
  Pick<BaseLayer, "x" | "y" | "width" | "height" | "rotation" | "zIndex">
> &
  ImmutableLayerFields;
type TextLayerChanges = Pick<
  TextLayer,
  | "content"
  | "fontFamily"
  | "fontSize"
  | "fontWeight"
  | "fontStyle"
  | "color"
  | "backgroundColor"
  | "textAlign"
  | "stroke"
> &
  ImmutableLayerFields;

/**
 * Story Canvas class
 * Manages all layers and rendering
 */
export class StoryCanvas {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private layers: Layer[] = [];
  private imageCache: Map<string, HTMLImageElement> = new Map();
  private fontsLoaded: Set<string> = new Set();

  constructor(canvas?: HTMLCanvasElement) {
    if (canvas) {
      this.canvas = canvas;
    } else {
      this.canvas = document.createElement("canvas");
    }
    this.canvas.width = CANVAS_WIDTH;
    this.canvas.height = CANVAS_HEIGHT;
    this.ctx = this.canvas.getContext("2d")!;

    // Initialize with default background
    this.layers = [
      {
        id: "background",
        type: "background",
        x: 0,
        y: 0,
        width: CANVAS_WIDTH,
        height: CANVAS_HEIGHT,
        rotation: 0,
        opacity: 1,
        zIndex: 0,
        visible: true,
        locked: true,
        fill: { type: "solid", color: "#000000" },
      },
    ];
  }

  // Get the canvas element
  getCanvas(): HTMLCanvasElement {
    return this.canvas;
  }

  // Freeze the pixels already rendered for export without reading later edits.
  snapshotRenderedCanvas(): HTMLCanvasElement {
    const copy = document.createElement("canvas");
    copy.width = this.canvas.width;
    copy.height = this.canvas.height;
    const context = copy.getContext("2d");
    if (!context) throw new Error("Failed to capture story canvas");
    context.drawImage(this.canvas, 0, 0);
    return copy;
  }

  // Get all layers
  getLayers(): Layer[] {
    return [...this.layers];
  }

  // Get layer by ID
  getLayer(id: string): Layer | undefined {
    return this.layers.find((l) => l.id === id);
  }

  // Add layer
  addLayer(layer: NewLayer): Layer {
    const maxZIndex = Math.max(0, ...this.layers.map((l) => l.zIndex));
    const newLayer: Layer = {
      ...layer,
      id: layer.id || generateLayerId(),
      zIndex: maxZIndex + 1,
    };
    this.layers.push(newLayer);
    return newLayer;
  }

  // Update layer
  updateLayer(id: string, updates: LayerChanges): void {
    const index = this.layers.findIndex((l) => l.id === id);
    const layer = this.layers[index];
    if (!layer) return;
    const {
      x = layer.x,
      y = layer.y,
      width = layer.width,
      height = layer.height,
      rotation = layer.rotation,
      zIndex = layer.zIndex,
    } = updates;
    this.layers[index] = { ...layer, x, y, width, height, rotation, zIndex };
  }

  updateTextLayer(id: string, updates: TextLayerChanges): void {
    const index = this.layers.findIndex((l) => l.id === id);
    const layer = this.layers[index];
    if (layer?.type !== "text") return;
    this.layers[index] = {
      ...layer,
      content: updates.content,
      fontFamily: updates.fontFamily,
      fontSize: updates.fontSize,
      fontWeight: updates.fontWeight,
      fontStyle: updates.fontStyle,
      color: updates.color,
      backgroundColor: updates.backgroundColor,
      textAlign: updates.textAlign,
      stroke: updates.stroke,
    };
  }

  setDrawingPaths(id: string, paths: DrawingPath[]): void {
    const index = this.layers.findIndex((l) => l.id === id);
    const layer = this.layers[index];
    if (layer?.type === "drawing") {
      this.layers[index] = { ...layer, paths };
    }
  }

  // Remove layer
  removeLayer(id: string): void {
    this.layers = this.layers.filter((l) => l.id !== id);
  }

  // Move layer to front
  bringToFront(id: string): void {
    const maxZIndex = Math.max(...this.layers.map((l) => l.zIndex));
    this.updateLayer(id, { zIndex: maxZIndex + 1 });
  }

  // Move layer to back
  sendToBack(id: string): void {
    const minZIndex = Math.min(
      ...this.layers
        .filter((l) => l.type !== "background")
        .map((l) => l.zIndex),
    );
    this.updateLayer(id, { zIndex: minZIndex - 1 });
  }

  // Set background
  setBackground(fill: BackgroundFill): void {
    const bgLayer = this.layers.find(
      (l) => l.type === "background",
    ) as BackgroundLayer;
    if (bgLayer) {
      bgLayer.fill = fill;
    }
  }

  // Load image and cache it
  async loadImage(src: string): Promise<HTMLImageElement> {
    if (this.imageCache.has(src)) {
      return this.imageCache.get(src)!;
    }

    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        this.imageCache.set(src, img);
        resolve(img);
      };
      img.onerror = reject;
      img.src = src;
    });
  }

  // Load font
  async loadFont(family: string): Promise<void> {
    if (this.fontsLoaded.has(family)) return;

    try {
      await document.fonts.load(`16px ${family}`);
      this.fontsLoaded.add(family);
    } catch (e) {
      console.warn(`Failed to load font: ${family}`, e);
    }
  }

  // Render all layers
  async render(): Promise<void> {
    drawStoryLayers(this.ctx, this.layers, this.imageCache);
  }

  // Export to blob
  async toBlob(
    type: "image/jpeg" | "image/png" = "image/jpeg",
    quality = 0.92,
  ): Promise<Blob> {
    await this.render();

    return new Promise((resolve, reject) => {
      this.canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error("Failed to create blob"));
        },
        type,
        quality,
      );
    });
  }

  // Export to data URL
  async toDataURL(
    type: "image/jpeg" | "image/png" = "image/jpeg",
    quality = 0.92,
  ): Promise<string> {
    await this.render();
    return this.canvas.toDataURL(type, quality);
  }

  // Hit test - find layer at point
  hitTest(x: number, y: number): Layer | null {
    return hitTest(this.layers, x, y);
  }

  // Create default text layer
  createTextLayer(content: string = ""): TextLayer {
    return {
      id: generateLayerId(),
      type: "text",
      x: CANVAS_WIDTH / 2 - 300,
      y: CANVAS_HEIGHT / 2 - 100,
      width: 600,
      height: 200,
      rotation: 0,
      opacity: 1,
      zIndex: 0,
      visible: true,
      locked: false,
      content,
      fontFamily: FONTS[0].family,
      fontSize: 64,
      fontWeight: "bold",
      fontStyle: "normal",
      color: "#ffffff",
      backgroundColor: "rgba(0,0,0,0.5)",
      backgroundPadding: 16,
      backgroundRadius: 12,
      textAlign: "center",
      lineHeight: 1.3,
      letterSpacing: 0,
    };
  }

  // Create media layer from image
  async createMediaLayer(src: string): Promise<MediaLayer> {
    const img = await this.loadImage(src);

    // Calculate size to fit in canvas while maintaining aspect ratio
    const maxSize = Math.min(CANVAS_WIDTH, CANVAS_HEIGHT) * 0.8;
    const scale = Math.min(maxSize / img.width, maxSize / img.height);
    const width = img.width * scale;
    const height = img.height * scale;

    return {
      id: generateLayerId(),
      type: "media",
      x: (CANVAS_WIDTH - width) / 2,
      y: (CANVAS_HEIGHT - height) / 2,
      width,
      height,
      rotation: 0,
      opacity: 1,
      zIndex: 0,
      visible: true,
      locked: false,
      src,
      originalWidth: img.width,
      originalHeight: img.height,
    };
  }

  // Create sticker layer
  createStickerLayer(src: string, isEmoji: boolean): StickerLayer {
    const size = isEmoji ? 150 : 200;
    return {
      id: generateLayerId(),
      type: "sticker",
      x: CANVAS_WIDTH / 2 - size / 2,
      y: CANVAS_HEIGHT / 2 - size / 2,
      width: size,
      height: size,
      rotation: 0,
      opacity: 1,
      zIndex: 0,
      visible: true,
      locked: false,
      src,
      isEmoji,
    };
  }

  // Create drawing layer
  createDrawingLayer(): DrawingLayer {
    return {
      id: generateLayerId(),
      type: "drawing",
      x: 0,
      y: 0,
      width: CANVAS_WIDTH,
      height: CANVAS_HEIGHT,
      rotation: 0,
      opacity: 1,
      zIndex: 0,
      visible: true,
      locked: false,
      paths: [],
    };
  }

  // Serialize state for saving
  serialize(): string {
    return JSON.stringify({
      version: 1,
      layers: this.layers,
    });
  }

  // Deserialize state
  deserialize(data: string): void {
    try {
      const parsed = JSON.parse(data);
      if (parsed.version === 1 && Array.isArray(parsed.layers)) {
        this.layers = parsed.layers;
      }
    } catch (e) {
      console.error("Failed to deserialize canvas state:", e);
    }
  }
}
