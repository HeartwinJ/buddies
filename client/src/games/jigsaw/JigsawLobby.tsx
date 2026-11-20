import { useRef, useState } from 'react';
import type { LobbyExtrasProps } from '../types.ts';
import { toast } from '../../ui.ts';

const MAX_SIDE = 2400;

/** Downscale (and re-encode, which also applies EXIF orientation) a picked photo before upload. */
async function prepareUpload(file: File): Promise<Blob> {
  let source: CanvasImageSource;
  let w: number;
  let h: number;
  try {
    const bmp = await createImageBitmap(file);
    source = bmp;
    w = bmp.width;
    h = bmp.height;
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      source = img;
      w = img.naturalWidth;
      h = img.naturalHeight;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
  if (!w || !h) throw new Error('Could not read that image');
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * k);
  cv.height = Math.round(h * k);
  cv.getContext('2d')!.drawImage(source, 0, 0, cv.width, cv.height);
  return new Promise((resolve, reject) =>
    cv.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not encode the image'))), 'image/jpeg', 0.9),
  );
}

export function JigsawLobby({ room, isHost, setOptions }: LobbyExtrasProps) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const image = String(room.options.image ?? 'random');
  const custom = image !== 'random';

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const blob = await prepareUpload(file);
      const res = await fetch('/api/images', { method: 'POST', headers: { 'Content-Type': blob.type }, body: blob });
      const data = (await res.json().catch(() => ({}))) as { file?: string; error?: string };
      if (!res.ok || !data.file) throw new Error(data.error ?? `Upload failed (${res.status})`);
      await setOptions({ image: data.file });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  return (
    <div className="jg-lobby">
      <span className="jg-lobby-label">Picture</span>
      {isHost ? (
        <div className="jg-seg" role="group" aria-label="Picture source">
          <button className={`btn ${!custom ? 'on' : ''}`} onClick={() => setOptions({ image: 'random' })} disabled={busy} aria-pressed={!custom}>
            🎲 Random photo
          </button>
          <button className={`btn ${custom ? 'on' : ''}`} onClick={() => input.current?.click()} disabled={busy} aria-pressed={custom}>
            {busy ? 'Uploading…' : custom ? '📷 Change photo' : '📷 Upload photo'}
          </button>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/*"
            hidden
            onChange={(e) => upload(e.target.files?.[0])}
          />
        </div>
      ) : (
        <span className="muted">{custom ? 'Uploaded photo' : 'Random photo'}</span>
      )}
      {custom && <img className="jg-lobby-thumb" src={`/api/images/${image}`} alt="Chosen puzzle photo" />}
    </div>
  );
}
