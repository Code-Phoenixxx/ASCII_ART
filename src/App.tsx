import { useEffect, useRef, useState } from 'react';
import AsciiView from './render/AsciiView';
import CameraCapture from './components/CameraCapture';
import Controls, { RESOLUTIONS } from './components/Controls';
import CropEditor from './components/CropEditor';
import ImageInput from './components/ImageInput';
import { convertToAscii, measureCharAspect } from './ascii/convert';
import { DEFAULT_RAMP } from './ascii/ramp';
import { copyText, downloadTxt, exportHtml, exportPng, exportSvg } from './export/exporters';
import { resolvePalette } from './render/renderAscii';
import { getDelegate, initSegmenter, segmentPerson, type ModelKey } from './segmentation/segmenter';
import {
  alphaForSelection,
  autoEnhanceSettings,
  buildPersonMask,
  canvasLuminance,
  drawOverlay,
  extractDetailCrop,
  extractPersonImageData,
  personCrop,
  upscaleConfidence,
  type PersonMaskData,
} from './segmentation/maskUtils';
import type { AsciiResult, AsciiSettings, CropRect, RenderMode, ResolutionMode } from './types';

const MAX_PROC = 1200; // processing resolution cap (longest side)

const DEFAULT_SETTINGS: AsciiSettings = {
  cols: 120,
  style: 'shape',
  ramp: DEFAULT_RAMP,
  dither: 'none',
  brightness: 0,
  contrast: 15,
  sharpness: 35,
  localContrast: 45,
  density: 115,
  edgeStrength: 45,
  invert: false,
  colored: false,
  theme: 'paper',
  segThreshold: 55,
  feather: 2,
  edgeAwareMask: true,
  faceBoost: true,
  saturation: 115,
};

type Stage = 'idle' | 'model' | 'segmenting' | 'converting';

const STAGE_TEXT: Record<Stage, string> = {
  idle: '',
  model: 'Loading local AI model...',
  segmenting: 'Isolating person from background...',
  converting: 'Rendering ASCII portrait...',
};

export default function App() {
  const [hasImage, setHasImage] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [procSize, setProcSize] = useState<{ w: number; h: number } | null>(null);
  const [seg, setSeg] = useState<PersonMaskData | null>(null);
  const [selectedPerson, setSelectedPerson] = useState<number | null>(null);
  const [crop, setCrop] = useState<CropRect | null>(null);
  const [settings, setSettings] = useState<AsciiSettings>(DEFAULT_SETTINGS);
  const [resMode, setResMode] = useState<ResolutionMode>('medium');
  const [mode, setMode] = useState<RenderMode>('mono');
  const [model, setModel] = useState<ModelKey>('multiclass');
  const [result, setResult] = useState<AsciiResult | null>(null);
  const [stage, setStage] = useState<Stage>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [fontSize, setFontSize] = useState(10);
  const [copied, setCopied] = useState(false);
  const [previewScale, setPreviewScale] = useState(1);
  const [delegate, setDelegate] = useState<string>('');

  const procCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const confRef = useRef<Float32Array | null>(null);
  const detailRef = useRef<Float32Array | null>(null);
  const guideLumRef = useRef<Float32Array | null>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);
  const imgURLRef = useRef<string | null>(null);
  const runIdRef = useRef(0);
  const genIdRef = useRef(0);

  const busy = stage !== 'idle';

  // ---------- image loading ----------
  const loadImage = async (img: HTMLImageElement) => {
    const runId = ++runIdRef.current;
    genIdRef.current++;
    setStage('model');
    setError(null);
    setNotice(null);
    setResult(null);
    setSeg(null);
    setCrop(null);

    const scale = Math.min(1, MAX_PROC / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingEnabled = true;
    (ctx as any).imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    procCanvasRef.current = c;
    guideLumRef.current = canvasLuminance(c);
    setProcSize({ w, h });
    setHasImage(true);

    try {
      await initSegmenter(model);
      setDelegate(getDelegate());
      if (runId !== runIdRef.current) return;
      setStage('segmenting');
      await new Promise((r) => setTimeout(r, 30));
      const { conf, detail, width, height } = segmentPerson(c);
      if (runId !== runIdRef.current) return;
      const up = upscaleConfidence(conf, width, height, w, h);
      confRef.current = up;
      detailRef.current = detail ? upscaleConfidence(detail, width, height, w, h) : null;
      rebuildMask(up, w, h, settings.segThreshold, settings.feather, settings.edgeAwareMask, true);
    } catch (e: any) {
      setError(segmentationError(e));
      setStage('idle');
    }
  };

  const loadFile = (file: File | Blob) => {
    if (imgURLRef.current) URL.revokeObjectURL(imgURLRef.current);
    const url = URL.createObjectURL(file);
    imgURLRef.current = url;
    const img = new Image();
    img.onload = () => loadImage(img);
    img.onerror = () => setError('Could not decode that image file.');
    img.src = url;
  };

  const loadSample = async (url: string) => {
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      await loadImage(img);
    } catch {
      setError('Could not load sample image: ' + url);
    }
  };

  const removeImage = () => {
    runIdRef.current++;
    genIdRef.current++;
    if (imgURLRef.current) URL.revokeObjectURL(imgURLRef.current);
    imgURLRef.current = null;
    procCanvasRef.current = null;
    confRef.current = null;
    detailRef.current = null;
    guideLumRef.current = null;
    setHasImage(false);
    setProcSize(null);
    setSeg(null);
    setCrop(null);
    setResult(null);
    setError(null);
    setNotice(null);
    setCameraOpen(false);
    setStage('idle');
  };

  // ---------- segmentation mask ----------
  const rebuildMask = (
    conf: Float32Array,
    w: number,
    h: number,
    threshold: number,
    feather: number,
    edgeAware: boolean,
    autoCrop: boolean,
  ) => {
    const data = buildPersonMask(conf, w, h, threshold, feather, edgeAware ? guideLumRef.current : null);
    setSeg(data);
    if (data.persons.length === 0) {
      setNotice('No clear person detected. Try lowering BG sensitivity, or crop manually.');
      setSelectedPerson(null);
      if (autoCrop) setCrop({ x: 0, y: 0, w, h });
      setStage('idle');
      return;
    }
    setNotice(data.persons.length > 1 ? data.persons.length + ' people detected - click a person in the preview or use the selector.' : null);
    setSelectedPerson((prev) => (prev && data.persons.some((p) => p.id === prev) ? prev : data.persons[0].id));
    if (autoCrop) {
      const sel = data.persons[0].id;
      setSelectedPerson(sel);
      setCrop(personCrop(data, sel, 0.06) || { x: 0, y: 0, w, h });
    }
    setStage('idle');
  };

  const rerunSegmentation = async (m: ModelKey) => {
    const c = procCanvasRef.current;
    if (!c) return;
    const runId = ++runIdRef.current;
    genIdRef.current++;
    setStage('model');
    setError(null);
    try {
      await initSegmenter(m);
      setDelegate(getDelegate());
      if (runId !== runIdRef.current) return;
      setStage('segmenting');
      await new Promise((r) => setTimeout(r, 30));
      const { conf, detail, width, height } = segmentPerson(c);
      if (runId !== runIdRef.current) return;
      const up = upscaleConfidence(conf, width, height, c.width, c.height);
      confRef.current = up;
      detailRef.current = detail ? upscaleConfidence(detail, width, height, c.width, c.height) : null;
      rebuildMask(up, c.width, c.height, settings.segThreshold, settings.feather, settings.edgeAwareMask, true);
    } catch (e: any) {
      setError(segmentationError(e));
      setStage('idle');
    }
  };

  // mask rebuild when threshold / feather / edgeAwareMask change
  useEffect(() => {
    if (!confRef.current || !procSize) return;
    const t = setTimeout(() => {
      if (confRef.current && procSize) {
        rebuildMask(confRef.current, procSize.w, procSize.h, settings.segThreshold, settings.feather, settings.edgeAwareMask, false);
      }
    }, 220);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.segThreshold, settings.feather, settings.edgeAwareMask]);

  // ---------- ASCII generation (with stale-response guard) ----------
  const generate = () => {
    const c = procCanvasRef.current;
    if (!c || !crop || !seg) return;
    const genId = ++genIdRef.current;
    const alpha = alphaForSelection(seg, selectedPerson);
    const idata = extractPersonImageData(c, alpha, crop);
    const detailCrop = detailRef.current ? extractDetailCrop(detailRef.current, c.width, crop) : null;
    const targetBgDark = resolvePalette(mode, settings.theme, settings.invert).dark;
    const s: AsciiSettings = { ...settings, colored: mode === 'color' };
    setStage('converting');
    convertToAscii(idata, s, measureCharAspect(), targetBgDark, detailCrop)
      .then((res) => {
        if (genId !== genIdRef.current) return; // drop outdated worker reply
        setResult(res);
        setStage('idle');
      })
      .catch((e) => {
        if (genId !== genIdRef.current) return;
        setError('ASCII conversion failed: ' + (e.message || e));
        setStage('idle');
      });
  };

  // debounced auto-regenerate once a portrait exists
  useEffect(() => {
    if (!seg || !crop || !result) return;
    const t = setTimeout(generate, 200);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, mode, crop, selectedPerson]);

  // ---------- preview painting ----------
  useEffect(() => {
    const pv = previewRef.current;
    const src = procCanvasRef.current;
    if (!pv || !src || !procSize) return;
    const base = seg ? drawOverlay(src, seg, selectedPerson) : src;
    pv.width = base.width;
    pv.height = base.height;
    pv.getContext('2d')!.drawImage(base, 0, 0);
    requestAnimationFrame(() => {
      const rect = pv.getBoundingClientRect();
      if (rect.width > 0) setPreviewScale(rect.width / pv.width);
    });
  }, [seg, selectedPerson, procSize, hasImage]);

  useEffect(() => {
    const onResize = () => {
      const pv = previewRef.current;
      if (pv && pv.width) setPreviewScale(pv.getBoundingClientRect().width / pv.width);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const onPreviewClick = (e: React.MouseEvent) => {
    const pv = previewRef.current;
    if (!pv || !seg || seg.persons.length < 1) return;
    const rect = pv.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * seg.width);
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * seg.height);
    if (x < 0 || y < 0 || x >= seg.width || y >= seg.height) return;
    const label = seg.labels[y * seg.width + x];
    if (label > 0) {
      setSelectedPerson(label);
      const cr = personCrop(seg, label, 0.06);
      if (cr) setCrop(cr);
    }
  };

  // ---------- misc actions ----------
  const patchSettings = (patch: Partial<AsciiSettings>) => setSettings((s) => ({ ...s, ...patch }));

  const onResMode = (m: ResolutionMode) => {
    setResMode(m);
    if (m !== 'custom') patchSettings({ cols: RESOLUTIONS[m] });
  };

  const onModel = (m: ModelKey) => {
    setModel(m);
    if (hasImage) rerunSegmentation(m);
  };

  const onAutoEnhance = () => {
    const c = procCanvasRef.current;
    if (!c || !seg) return;
    const alpha = alphaForSelection(seg, selectedPerson);
    const sug = autoEnhanceSettings(c, alpha);
    patchSettings({ brightness: sug.brightness, contrast: sug.contrast });
  };

  const onReset = () => {
    setSettings({ ...DEFAULT_SETTINGS, cols: settings.cols });
    setMode('mono');
  };

  const asciiText = result ? result.rows.join('\n') : '';

  const onCopy = async () => {
    if (!result) return;
    try {
      await copyText(asciiText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError('Clipboard access failed. Your browser may require a secure context (https or localhost).');
    }
  };

  // test hook (local only; lets automated checks drive the app)
  useEffect(() => {
    (window as any).__aps = {
      loadFromUrl: async (url: string) => {
        const img = new Image();
        img.src = url;
        await img.decode();
        await loadImage(img);
      },
      getText: () => asciiText,
      setCrop: (c: CropRect) => setCrop(c),
      getCrop: () => crop,
      getState: () => ({
        stage,
        persons: seg ? seg.persons.length : 0,
        rows: result ? result.rowCount : 0,
        cols: result ? result.cols : 0,
        error,
        notice,
        delegate,
      }),
    };
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setFullscreen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const ready = !!seg && !!crop;
  const outputBg = resolvePalette(mode, settings.theme, settings.invert).bg;

  return (
    <div className="app">
      <header className="header">
        <h1>ASCII Portrait Studio</h1>
        <p>Turn your photographs into detailed character portraits — shape-matching, contours, Braille &amp; true-color.</p>
      </header>

      <main className="workspace">
        <section className="panel panel-left">
          <div className="panel-head">
            <h2>Source</h2>
            {delegate && hasImage && <span className="badge">{'engine: ' + delegate.toLowerCase()}</span>}
          </div>
          {!cameraOpen && (
            <ImageInput
              onFile={loadFile}
              onSample={loadSample}
              hasImage={hasImage}
              onRemove={removeImage}
              onOpenCamera={() => setCameraOpen(true)}
            />
          )}
          {cameraOpen && (
            <>
              <CameraCapture onCapture={(b) => { setCameraOpen(false); loadFile(b); }} />
              <button className="btn btn-small" onClick={() => setCameraOpen(false)}>Back to upload</button>
            </>
          )}
          {hasImage && procSize && (
            <div className="preview-wrap">
              <canvas ref={previewRef} className="preview" onClick={onPreviewClick} />
              {crop && (
                <CropEditor crop={crop} imageW={procSize.w} imageH={procSize.h} scale={previewScale} onChange={setCrop} />
              )}
            </div>
          )}
          {seg && seg.persons.length > 1 && (
            <div className="person-chips">
              {seg.persons.map((p) => (
                <button
                  key={p.id}
                  className={'chip' + (selectedPerson === p.id ? ' active' : '')}
                  onClick={() => {
                    setSelectedPerson(p.id);
                    const cr = personCrop(seg, p.id, 0.06);
                    if (cr) setCrop(cr);
                  }}
                >
                  {'Person ' + p.id}
                </button>
              ))}
              <button
                className={'chip' + (selectedPerson === null ? ' active' : '')}
                onClick={() => {
                  setSelectedPerson(null);
                  const cr = personCrop(seg, null, 0.06);
                  if (cr) setCrop(cr);
                }}
              >
                All
              </button>
            </div>
          )}
          {hasImage && <p className="hint">Drag the crop box to adjust framing. Click a highlighted person to select them.</p>}
        </section>

        <section className="panel panel-right">
          <div className="panel-head">
            <h2>Portrait</h2>
            {result && <span className="badge">{result.cols + ' x ' + result.rowCount + ' chars'}</span>}
          </div>
          {busy && (
            <div className="status">
              <span className="spinner" />
              <span>{STAGE_TEXT[stage]}</span>
            </div>
          )}
          {error && <div className="error-box"><p>{error}</p></div>}
          {notice && !error && <div className="notice-box"><p>{notice}</p></div>}
          {result ? (
            <>
              <div className="ascii-scroll" style={{ background: outputBg }}>
                <AsciiView result={result} mode={mode} fontSize={fontSize} invert={settings.invert} theme={settings.theme} />
              </div>
              <div className="output-actions">
                <label className="zoom-row">
                  <span>Zoom</span>
                  <input type="range" min={5} max={20} value={fontSize} onChange={(e) => setFontSize(Number(e.target.value))} />
                </label>
                <button className="btn btn-small" onClick={onCopy}>{copied ? 'Copied!' : 'Copy ASCII'}</button>
                <button className="btn btn-small" onClick={() => downloadTxt('ascii-portrait.txt', asciiText)}>TXT</button>
                <button className="btn btn-small" onClick={() => exportPng('ascii-portrait.png', result, mode, false, settings.invert, settings.theme)}>PNG</button>
                <button className="btn btn-small" onClick={() => exportPng('ascii-portrait-transparent.png', result, mode, true, settings.invert, settings.theme)}>PNG (alpha)</button>
                <button className="btn btn-small" onClick={() => exportSvg('ascii-portrait.svg', result, mode, false, settings.invert, settings.theme)}>SVG</button>
                <button className="btn btn-small" onClick={() => exportHtml('ascii-portrait.html', result, mode, settings.invert, settings.theme)}>HTML</button>
                <button className="btn btn-small" onClick={() => setFullscreen(true)}>Full screen</button>
              </div>
            </>
          ) : (
            !busy && (
              <div className="empty-state">
                <div className="empty-icon">&#167;</div>
                <p>{hasImage ? 'Press "Generate portrait" to render.' : 'Load a photo or pick a sample to see the ASCII portrait here.'}</p>
              </div>
            )
          )}
        </section>
      </main>

      <Controls
        settings={settings}
        onSettings={patchSettings}
        resMode={resMode}
        onResMode={onResMode}
        mode={mode}
        onMode={setMode}
        model={model}
        onModel={onModel}
        onAutoEnhance={onAutoEnhance}
        onGenerate={generate}
        onReset={onReset}
        ready={ready}
        busy={busy}
      />

      <footer className="footer">
        <p>All processing happens on your device. Photos and AI inference never leave this browser.</p>
      </footer>

      {fullscreen && result && (
        <div className="modal" onClick={() => setFullscreen(false)}>
          <div className="modal-body" onClick={(e) => e.stopPropagation()}>
            <button className="btn btn-small modal-close" onClick={() => setFullscreen(false)}>Close (Esc)</button>
            <AsciiView result={result} mode={mode} fontSize={14} invert={settings.invert} theme={settings.theme} />
          </div>
        </div>
      )}
    </div>
  );
}

function segmentationError(e: any): string {
  const msg = String((e && e.message) || e);
  if (/fetch|network|404|Failed to fetch|load/i.test(msg))
    return 'Could not load the local AI model files. Run "npm run setup:models" in the project folder to download them, then reload. (' + msg + ')';
  return 'Person segmentation failed: ' + msg;
}
