import { useCallback, useRef, useState } from 'react';

const ACCEPTED = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
const MAX_BYTES = 40 * 1024 * 1024;

const SAMPLES = [
  { label: 'Einstein', url: '/test-assets/portrait-einstein.jpg' },
  { label: 'Lamarr', url: '/test-assets/portrait-lamarr.jpg' },
  { label: 'Lincoln', url: '/test-assets/portrait-lincoln.jpg' },
  { label: 'Group', url: '/test-assets/group-solvay.jpg' },
];

interface Props {
  onFile: (file: File) => void;
  onSample: (url: string) => void;
  hasImage: boolean;
  onRemove: () => void;
  onOpenCamera: () => void;
}

export default function ImageInput({ onFile, onSample, hasImage, onRemove, onOpenCamera }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const validate = useCallback((f: File): boolean => {
    if (!ACCEPTED.includes(f.type)) {
      setError('Unsupported format. Please use JPG, PNG or WEBP.');
      return false;
    }
    if (f.size > MAX_BYTES) {
      setError('Image is too large (max 40 MB).');
      return false;
    }
    setError(null);
    return true;
  }, []);

  const handle = useCallback((f?: File | null) => {
    if (f && validate(f)) onFile(f);
  }, [onFile, validate]);

  return (
    <div
      className={'dropzone' + (dragOver ? ' drag-over' : '')}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); handle(e.dataTransfer.files?.[0]); }}
    >
      <input
        ref={inputRef}
        type="file"
        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
        hidden
        onChange={(e) => { handle(e.target.files?.[0]); e.target.value = ''; }}
      />
      {!hasImage ? (
        <div className="dropzone-empty">
          <div className="dropzone-icon">&#128247;</div>
          <p className="dropzone-title">Drop a portrait photo here</p>
          <p className="dropzone-sub">JPG, JPEG, PNG or WEBP &mdash; processed locally, never uploaded</p>
          <div className="dropzone-buttons">
            <button className="btn btn-primary" onClick={() => inputRef.current?.click()}>Browse image</button>
            <button className="btn" onClick={onOpenCamera}>Use camera</button>
          </div>
          <div className="sample-row">
            <span className="sample-label">Or try a sample:</span>
            {SAMPLES.map((s) => (
              <button key={s.url} className="btn btn-small" onClick={() => onSample(s.url)}>{s.label}</button>
            ))}
          </div>
          {error && <p className="error-text">{error}</p>}
        </div>
      ) : (
        <div className="dropzone-filled">
          <button className="btn btn-small" onClick={() => inputRef.current?.click()}>Replace</button>
          <button className="btn btn-small" onClick={onOpenCamera}>Camera</button>
          <button className="btn btn-small btn-danger" onClick={onRemove}>Remove</button>
          {error && <p className="error-text">{error}</p>}
        </div>
      )}
    </div>
  );
}
