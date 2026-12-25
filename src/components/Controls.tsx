import type { AsciiSettings, RenderMode, ResolutionMode } from '../types';
import { RAMPS } from '../ascii/ramp.ts';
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

export default function Controls(p: Props) {
  const s = p.settings;
  return (
    <section className="controls">
      <div className="controls-grid">
        <div className="control-group">
          <h3>Output</h3>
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
          <label className="field">
          <span>Character ramp</span>
          <select className="select" value={s.ramp} onChange={(e) => p.onSettings({ ramp: e.target.value })}>
            {Object.entries(RAMPS).map(([k, r]) => (
              <option key={k} value={r.chars}>{r.label}</option>
            ))}
          </select>
          </label>
          <div className="field">
            <span>Mode</span>
            <div className="segmented">
              <button className={p.mode === 'mono' ? 'active' : ''} onClick={() => p.onMode('mono')}>Monochrome</button>
              <button className={p.mode === 'color' ? 'active' : ''} onClick={() => p.onMode('color')}>Colored</button>
            </div>
          </div>
          <Slider label="Ink density" min={25} max={250} value={s.density} onChange={(v) => p.onSettings({ density: v })} disabled={!p.ready} />
          <label className="check-row">
            <input type="checkbox" checked={s.invert} onChange={(e) => p.onSettings({ invert: e.target.checked })} disabled={!p.ready} />
            <span>Invert (light-on-dark terminal style)</span>
          </label>
        </div>

        <div className="control-group">
          <h3>Image</h3>
          <Slider label="Contrast" min={-100} max={100} value={s.contrast} onChange={(v) => p.onSettings({ contrast: v })} disabled={!p.ready} />
          <Slider label="Brightness" min={-100} max={100} value={s.brightness} onChange={(v) => p.onSettings({ brightness: v })} disabled={!p.ready} />
          <Slider label="Sharpness" min={0} max={100} value={s.sharpness} onChange={(v) => p.onSettings({ sharpness: v })} disabled={!p.ready} />
          <Slider label="Local contrast" min={0} max={100} value={s.localContrast} onChange={(v) => p.onSettings({ localContrast: v })} disabled={!p.ready} />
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
