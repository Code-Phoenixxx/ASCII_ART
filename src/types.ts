export type RenderMode = 'mono' | 'color';
export type ResolutionMode = 'low' | 'medium' | 'high' | 'ultra' | 'custom';
export type AsciiStyle = 'brightness' | 'shape' | 'contour' | 'braille' | 'halfblock';
export type DitherMode = 'none' | 'atkinson' | 'floyd';
export type ThemeId = 'paper' | 'terminal' | 'green' | 'amber' | 'blueprint';

export interface AsciiSettings {
  cols: number;            // character width of the output
  style: AsciiStyle;       // conversion algorithm
  ramp: string;            // density ramp, dense -> light
  dither: DitherMode;      // error-diffusion dithering
  brightness: number;      // -100..100
  contrast: number;        // -100..100
  sharpness: number;       // 0..100 (unsharp mask)
  localContrast: number;   // 0..100 (CLAHE-lite)
  density: number;         // 25..250, 100 = neutral ink density
  edgeStrength: number;    // 0..100 contour blending strength
  invert: boolean;
  colored: boolean;
  theme: ThemeId;          // palette preset (mono mode)
  segThreshold: number;    // 0..100 background removal sensitivity
  feather: number;         // 0..8 px mask edge feather (processing px)
  edgeAwareMask: boolean;  // guided-filter refinement against photo edges
  faceBoost: boolean;      // extra detail on face/hair from multiclass masks
  saturation: number;      // 0..200 (color mode saturation, 100 = natural)
}

export interface AsciiResult {
  rows: string[];
  cols: number;
  rowCount: number;
  colors: Uint8Array | null;   // rowCount*cols*3 when colored (fg RGB)
  bgColors: Uint8Array | null; // rowCount*cols*3 for half-block background RGB
}

export interface PersonBlob {
  id: number;
  pixelCount: number;
  bbox: { x: number; y: number; w: number; h: number };
  centroid: { x: number; y: number };
}

export interface CropRect { x: number; y: number; w: number; h: number }
