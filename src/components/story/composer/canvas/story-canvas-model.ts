/** Shared dimensions and layer model for story rendering and hit testing. */

// Canvas dimensions (9:16 aspect ratio, Instagram story size)
export const CANVAS_WIDTH = 1080;
export const CANVAS_HEIGHT = 1920;

// Layer types
type LayerType = "background" | "media" | "text" | "sticker" | "drawing";

// Base layer interface
export interface BaseLayer {
  id: string;
  type: LayerType;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  zIndex: number;
  visible: boolean;
  locked: boolean;
}

// Background layer
export interface BackgroundLayer extends BaseLayer {
  type: "background";
  fill: BackgroundFill;
}

export type BackgroundFill =
  | { type: "solid"; color: string }
  | { type: "gradient"; colors: string[]; angle: number }
  | { type: "image"; src: string }
  | { type: "transparent" };

// Media layer (images)
export interface MediaLayer extends BaseLayer {
  type: "media";
  src: string; // blob URL or data URL
  originalWidth: number;
  originalHeight: number;
  filter?: ImageFilter;
  cropRect?: { x: number; y: number; width: number; height: number };
}

// Image filters
export interface ImageFilter {
  brightness: number; // 0-200, default 100
  contrast: number; // 0-200, default 100
  saturation: number; // 0-200, default 100
  blur: number; // 0-20, default 0
  sepia: number; // 0-100, default 0
  grayscale: number; // 0-100, default 0
  hueRotate: number; // 0-360, default 0
}

// Text layer
export interface TextLayer extends BaseLayer {
  type: "text";
  content: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: "normal" | "bold";
  fontStyle: "normal" | "italic";
  color: string;
  backgroundColor?: string;
  backgroundPadding: number;
  backgroundRadius: number;
  textAlign: "left" | "center" | "right";
  lineHeight: number;
  letterSpacing: number;
  stroke?: { color: string; width: number };
  shadow?: { color: string; blur: number; offsetX: number; offsetY: number };
}

// Sticker layer (emoji, images, etc.)
export interface StickerLayer extends BaseLayer {
  type: "sticker";
  src: string; // emoji character or image URL
  isEmoji: boolean;
}

// Drawing layer (freehand)
export interface DrawingLayer extends BaseLayer {
  type: "drawing";
  paths: DrawingPath[];
}

export interface DrawingPath {
  points: { x: number; y: number }[];
  color: string;
  width: number;
  opacity: number;
}

// Union type for all layers
export type Layer =
  BackgroundLayer | MediaLayer | TextLayer | StickerLayer | DrawingLayer;

export const FONTS = [
  {
    id: "sans",
    name: "story.fontGothic",
    family: '"Hiragino Sans", "Noto Sans JP", sans-serif',
  },
  {
    id: "serif",
    name: "story.fontMincho",
    family: '"Hiragino Mincho ProN", "Noto Serif JP", serif',
  },
  {
    id: "rounded",
    name: "story.fontRounded",
    family: '"Hiragino Maru Gothic ProN", "M PLUS Rounded 1c", sans-serif',
  },
  {
    id: "handwriting",
    name: "story.fontHandwriting",
    family: '"Zen Kurenaido", "Klee One", cursive',
  },
  {
    id: "pop",
    name: "story.fontPop",
    family: '"Kosugi Maru", "M PLUS Rounded 1c", sans-serif',
  },
  {
    id: "mono",
    name: "story.fontMono",
    family: '"Source Code Pro", "Noto Sans Mono", monospace',
  },
];
