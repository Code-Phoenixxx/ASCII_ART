import type { AsciiSettings, AsciiStyle, DitherMode, RenderMode, ResolutionMode, ThemeId } from '../types';
import { RAMPS, THEMES } from '../ascii/ramp.ts';
import { calibrateRamp } from '../ascii/glyphAtlas';
import { MONO_FONT } from '../ascii/convert';
import type { ModelKey } from '../segmentation/segmenter';
import { MODEL_INFO } from '../segmentation/segmenter';

export const RESOLUTIONS: Record<Exclude<ResolutionMode, 'custom'>, number> = { low: 80, medium: 120, high: 180, ultra: 240 };

interface Props {
  settings: AsciiSettings;
  onSettings: (patch: Partial<AsciiSettings>) => void;
  resMode: ResolutionMode;
  onResMode: (m: ResolutionMode) => void;
  mode: RenderMode;
  onMode: (m: RenderMode) => void;
  model: ModelKey;
  onModel: (m: ModelKey) => void;
  onAutoEnhance: () => void;
  onGenerate: () => void;
  onReset: () => void;
  ready: boolean;
  busy: boolean;
}

function Slider({ label, value, min, max, onChange, disabled }: { label: string; value: number; min: number; max: number; onChange: (v: number) => void; disabled?: boolean }) {
  return (
    <label className="slider-row">
      <span className="slider-label">{label}</span>
      <input type="range" min={min} max={max} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
      <span className="slider-value">{value}</span>
    </label>
  );
}

const STYLE_LABELS: Record<AsciiStyle, string> = {
  shape: 'Shape match (sharpest ASCII)',
  contour: 'Edge contour (/ \\ | -)',
  braille: 'Braille dots (8x resolution)',
  halfblock: 'Half-block (2x vertical)',
  brightness: 'Classic brightness ramp',
};

const DITHER_LABELS: Record<DitherMode, string> = {
  none: 'None',
  atkinson: 'Atkinson (crisp portrait)',
  floyd: 'Floyd-Steinberg (smooth)',
};

export default function Controls(p: Props) {
  const s = p.settings;
  const usesRamp = s.style === 'brightness' || s.style === 'contour';
  const usesEdge = s.style === 'shape' || s.style === 'contour';
  const usesDither = s.style === 'brightness' || s.style === 'contour' || s.style === 'braille' || (s.style === 'halfblock' && p.mode === 'mono');
  const isPresetRamp = Object.values(RAMPS).some((r) => r.chars === s.ramp);

  return (
    <section className="controls">
      <div className="controls-grid">
        <div className="control-group">
          <h3>Output</h3>
          <label className="field">
            <span>Style</span>
            <select className="select" value={s.style} onChange={(e) => p.onSettings({ style: e.target.value as AsciiStyle })}>
              {(Object.keys(STYLE_LABELS) as AsciiStyle[]).map((k) => (
                <option key={k} value={k}>{STYLE_LABELS[k]}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Resolution</span>
            <select className="select" value={p.resMode} onChange={(e) => p.onResMode(e.target.value as ResolutionMode)}>
              <option value="low">Low - 80 cols</option>
              <option value="medium">Medium - 120 cols</option>
              <option value="high">High - 180 cols</option>
              <option value="ultra">Ultra - 240 cols</option>
              <option value="custom">Custom</option>
            </select>
          </label>
          {p.resMode === 'custom' && (
            <Slider label="Columns" min={40} max={400} value={s.cols} onChange={(v) => p.onSettings({ cols: v })} />
          )}
          {usesRamp && (
            <label className="field">
              <span>Character ramp</span>
              <div className="inline-row">
                <select
                  className="select"
                  value={isPresetRamp ? s.ramp : '__custom__'}
                  onChange={(e) => {
                    if (e.target.value !== '__custom__') p.onSettings({ ramp: e.target.value });
                  }}
                >
                  {Object.entries(RAMPS).map(([k, r]) => (
                    <option key={k} value={r.chars}>{r.label}</option>
                  ))}
                  {!isPresetRamp && <option value="__custom__">Custom ramp</option>}
                </select>
                <button
                  className="btn btn-small"
                  title="Auto-sort ramp characters by real font ink density"
                  onClick={() => p.onSettings({ ramp: calibrateRamp(s.ramp, MONO_FONT) })}
                >
                  Calibrate
                </button>
              </div>
              <input
                type="text"
                className="text-input"
                value={s.ramp}
                aria-label="Custom character ramp"
                onChange={(e) => p.onSettings({ ramp: e.target.value })}
                placeholder="Dense to light characters..."
              />
            </label>
          )}
          {usesDither && (
            <label className="field">
              <span>Dithering</span>
              <select className="select" value={s.dither} onChange={(e) => p.onSettings({ dither: e.target.value as DitherMode })}>
                {(Object.keys(DITHER_LABELS) as DitherMode[]).map((k) => (
                  <option key={k} value={k}>{DITHER_LABELS[k]}</option>
                ))}
              </select>
            </label>
          )}
          <div className="field">
            <span>Mode</span>
            <div className="segmented">
              <button className={p.mode === 'mono' ? 'active' : ''} onClick={() => p.onMode('mono')}>Monochrome</button>
              <button className={p.mode === 'color' ? 'active' : ''} onClick={() => p.onMode('color')}>Colored</button>
            </div>
          </div>
          {p.mode === 'mono' && (
            <label className="field">
              <span>Theme</span>
              <select className="select" value={s.theme} onChange={(e) => p.onSettings({ theme: e.target.value as ThemeId })}>
                {(Object.keys(THEMES) as ThemeId[]).map((k) => (
                  <option key={k} value={k}>{THEMES[k].label}</option>
                ))}
              </select>
            </label>
          )}
          <Slider label="Ink density" min={25} max={250} value={s.density} onChange={(v) => p.onSettings({ density: v })} disabled={!p.ready} />
          {p.mode === 'color' && (
            <Slider label="Saturation" min={0} max={200} value={s.saturation} onChange={(v) => p.onSettings({ saturation: v })} disabled={!p.ready} />
          )}
          <label className="check-row">
            <input type="checkbox" checked={s.invert} onChange={(e) => p.onSettings({ invert: e.target.checked })} disabled={!p.ready} />
            <span>{p.mode === 'color' ? 'Light background' : 'Invert (light-on-dark)'}</span>
          </label>
        </div>

        <div className="control-group">
          <h3>Image</h3>
          <Slider label="Contrast" min={-100} max={100} value={s.contrast} onChange={(v) => p.onSettings({ contrast: v })} disabled={!p.ready} />
          <Slider label="Brightness" min={-100} max={100} value={s.brightness} onChange={(v) => p.onSettings({ brightness: v })} disabled={!p.ready} />
          <Slider label="Sharpness" min={0} max={100} value={s.sharpness} onChange={(v) => p.onSettings({ sharpness: v })} disabled={!p.ready} />
          <Slider label="Local contrast" min={0} max={100} value={s.localContrast} onChange={(v) => p.onSettings({ localContrast: v })} disabled={!p.ready} />
          {usesEdge && (
            <Slider label="Edge strength" min={0} max={100} value={s.edgeStrength} onChange={(v) => p.onSettings({ edgeStrength: v })} disabled={!p.ready} />
          )}
          <button className="btn" onClick={p.onAutoEnhance} disabled={!p.ready || p.busy}>Auto-enhance</button>
        </div>

        <div className="control-group">
          <h3>Person isolation</h3>
          <label className="field">
            <span>AI model</span>
            <select className="select" value={p.model} onChange={(e) => p.onModel(e.target.value as ModelKey)}>
              {(Object.keys(MODEL_INFO) as ModelKey[]).map((k) => (
                <option key={k} value={k}>{MODEL_INFO[k].label}</option>
              ))}
            </select>
          </label>
          <Slider label="BG sensitivity" min={0} max={100} value={s.segThreshold} onChange={(v) => p.onSettings({ segThreshold: v })} disabled={!p.ready} />
          <Slider label="Edge feather" min={0} max={8} value={s.feather} onChange={(v) => p.onSettings({ feather: v })} disabled={!p.ready} />
          <label className="check-row">
            <input type="checkbox" checked={s.edgeAwareMask} onChange={(e) => p.onSettings({ edgeAwareMask: e.target.checked })} disabled={!p.ready} />
            <span>Edge-aware mask refinement (guided filter)</span>
          </label>
          <label className="check-row" style={{ marginTop: 8 }}>
            <input type="checkbox" checked={s.faceBoost} onChange={(e) => p.onSettings({ faceBoost: e.target.checked })} disabled={!p.ready} />
            <span>Boost face &amp; hair detail (multiclass)</span>
          </label>
        </div>
      </div>

      <div className="controls-actions">
        <button className="btn btn-primary btn-big" onClick={p.onGenerate} disabled={!p.ready || p.busy}>
          {p.busy ? 'Working...' : 'Generate portrait'}
        </button>
        <button className="btn" onClick={p.onReset} disabled={p.busy}>Reset settings</button>
      </div>
    </section>
  );
}
