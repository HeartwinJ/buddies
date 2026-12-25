import { useEffect, useRef, useState } from 'react';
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

/** The id of a stock photo picked as the room's image, or null for a random or uploaded one. */
const stockId = (image: string) => {
  const id = /^picsum-(\d+)\.jpg$/.exec(image)?.[1];
  return id === undefined ? null : Number(id); // 0 is a photo too
};
const thumb = (id: number) => `/api/jigsaw/thumbs/${id}`;

/** Six stock photos that suit the piece count; new ones when it changes and on shuffle(). */
function useStockPhotos(code: string, pieces: number, on: boolean) {
  const [photos, setPhotos] = useState<number[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const shown = useRef<number[]>([]);

  useEffect(() => {
    if (!on) return;
    const stop = new AbortController();
    setFailed(false);
    void (async () => {
      try {
        const q = new URLSearchParams({ room: code, pieces: String(pieces), not: shown.current.join() });
        const res = await fetch(`/api/jigsaw/photos?${q}`, { signal: stop.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const { photos: ids } = (await res.json()) as { photos: number[] };
        if (stop.signal.aborted) return;
        shown.current = ids;
        setPhotos(ids);
      } catch {
        if (!stop.signal.aborted) setFailed(true);
      }
    })();
    return () => stop.abort();
  }, [code, pieces, on, round]);

  return { photos, failed, shuffle: () => setRound((r) => r + 1) };
}

export function JigsawLobby({ room, isHost, setOptions }: LobbyExtrasProps) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const image = String(room.options.image ?? 'random');
  const stock = stockId(image);
  const random = image === 'random';
  const uploaded = !random && stock === null;
  const { photos, failed, shuffle } = useStockPhotos(room.code, Number(room.options.pieces ?? 100), isHost);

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
          <button className={`btn ${random ? 'on' : ''}`} onClick={() => setOptions({ image: 'random' })} disabled={busy} aria-pressed={random}>
            🎲 Surprise us
          </button>
          <button className={`btn ${uploaded ? 'on' : ''}`} onClick={() => input.current?.click()} disabled={busy} aria-pressed={uploaded}>
            {busy ? 'Uploading…' : uploaded ? '📷 Change photo' : '📷 Upload photo'}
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
        <span className="muted">{random ? 'Surprise photo' : uploaded ? 'Uploaded photo' : 'Picked by the host'}</span>
      )}
      {/* The host sees a picked photo among the six, unless they've shuffled since. */}
      {!random && !(isHost && stock !== null && photos?.includes(stock)) && (
        <img className="jg-lobby-thumb" src={stock !== null ? thumb(stock) : `/api/images/${image}`} alt="Chosen puzzle photo" />
      )}
      {isHost && (
        <div className="jg-photos">
          {failed ? (
            <span className="muted">Couldn’t load photos to choose from.</span>
          ) : (
            <div className="jg-photo-grid" role="group" aria-label="Pick a photo">
              {(photos ?? Array<null>(6).fill(null)).map((id, i) =>
                id === null ? (
                  <span key={i} className="jg-photo" />
                ) : (
                  <button
                    key={id}
                    className={`jg-photo ${id === stock ? 'on' : ''}`}
                    onClick={() => setOptions({ image: `picsum-${id}.jpg` })}
                    disabled={busy}
                    aria-pressed={id === stock}
                    aria-label={`Photo ${i + 1}`}
                  >
                    <img src={thumb(id)} alt="" />
                  </button>
                ),
              )}
            </div>
          )}
          <button className="btn jg-shuffle" onClick={shuffle} disabled={busy}>
            {failed ? '🔄 Try again' : '🔀 Shuffle'}
          </button>
        </div>
      )}
    </div>
  );
}
