export type RenderMode = 'mono' | 'color';
export type ResolutionMode = 'low' | 'medium' | 'high' | 'ultra' | 'custom';

export interface AsciiSettings {
  cols: number;            // character width of the output
  ramp: string;            // density ramp, dense -> light
  brightness: number;      // -100..100
  contrast: number;        // -100..100
  sharpness: number;       // 0..100 (unsharp mask)
  localContrast: number;   // 0..100 (CLAHE-lite)
  density: number;         // 25..250, 100 = neutral ink density
  invert: boolean;
  colored: boolean;
  segThreshold: number;    // 0..100 background removal sensitivity
  feather: number;         // 0..8 px mask edge feather (processing px)
}

export interface AsciiResult {
  rows: string[];
  cols: number;
  rowCount: number;
  colors: Uint8Array | null; // rowCount*cols*3 when colored
}

export interface PersonBlob {
  id: number;
  pixelCount: number;
  bbox: { x: number; y: number; w: number; h: number };
  centroid: { x: number; y: number };
}

export interface CropRect { x: number; y: number; w: number; h: number }
