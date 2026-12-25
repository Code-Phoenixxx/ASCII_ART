import { useCallback, useEffect, useRef, useState } from 'react';

interface Props {
  onCapture: (blob: Blob) => void;
}

export default function CameraCapture({ onCapture }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceId, setDeviceId] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  const start = useCallback(async (id?: string) => {
    setStarting(true);
    setError(null);
    stop();
    try {
      const constraints: MediaStreamConstraints = {
        audio: false,
        video: id
          ? { deviceId: { exact: id } }
          : { facingMode: 'user', width: { ideal: 1920 }, height: { ideal: 1080 } },
      };
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      const all = await navigator.mediaDevices.enumerateDevices();
      setDevices(all.filter((d) => d.kind === 'videoinput'));
    } catch (e: any) {
      const name = e && e.name;
      if (name === 'NotAllowedError' || name === 'SecurityError')
        setError('Camera permission was denied. Allow camera access in your browser settings and try again.');
      else if (name === 'NotFoundError' || name === 'OverconstrainedError')
        setError('No usable camera was found on this device.');
      else
        setError('Could not start the camera: ' + ((e && e.message) || e));
    } finally {
      setStarting(false);
    }
  }, [stop]);

  useEffect(() => {
    start();
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const switchDevice = (id: string) => {
    setDeviceId(id);
    start(id);
  };

  const capture = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = video.videoWidth;
    c.height = video.videoHeight;
    c.getContext('2d')!.drawImage(video, 0, 0);
    c.toBlob((b) => { if (b) onCapture(b); }, 'image/jpeg', 0.95);
  };

  return (
    <div className="camera-panel">
      {error ? (
        <div className="error-box">
          <p>{error}</p>
          <button className="btn" onClick={() => start(deviceId || undefined)}>Retry camera</button>
        </div>
      ) : (
        <>
          <video ref={videoRef} autoPlay playsInline muted className="camera-video" />
          <div className="camera-actions">
            {devices.length > 1 && (
              <select className="select" value={deviceId} onChange={(e) => switchDevice(e.target.value)} title="Switch camera">
                {devices.map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>{d.label || 'Camera ' + (i + 1)}</option>
                ))}
              </select>
            )}
            <button className="btn btn-primary" onClick={capture} disabled={starting}>Capture photo</button>
          </div>
        </>
      )}
    </div>
  );
}
