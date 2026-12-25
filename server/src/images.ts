import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { open, readFile, readdir, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { IMAGES_DIR, ROOMS_DIR } from './paths.ts';
import type { PrepareResult } from './hooks.ts';
import { PHOTOS, photoSize, pickPhotos, type Photo } from './photos.ts';

/** Image store for jigsaw puzzles: random stock photos, uploads, and a generated fallback. */

export const IMAGE_FILE_RE = /^[a-z0-9-]{1,64}\.(jpg|png|webp)$/;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 12_000;

export function ensureImageDir() {
  mkdirSync(IMAGES_DIR, { recursive: true });
}

export function imagePath(file: string): string | null {
  return IMAGE_FILE_RE.test(file) ? path.join(IMAGES_DIR, file) : null;
}

export interface ImageInfo {
  ext: 'jpg' | 'png' | 'webp';
  w: number;
  h: number;
}

/** Sniff type + pixel size from the file header (JPEG / PNG / WebP). */
export function imageInfo(b: Buffer): ImageInfo | null {
  if (b.length < 30) return null;
  // PNG
  if (b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) {
    return { ext: 'png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  }
  // WebP
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const kind = b.toString('latin1', 12, 16);
    if (kind === 'VP8 ') return { ext: 'webp', w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') {
      const bits = b.readUInt32LE(21);
      return { ext: 'webp', w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
    }
    if (kind === 'VP8X') return { ext: 'webp', w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    return null;
  }
  // JPEG: walk segments to the first start-of-frame marker
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const m = b[i + 1];
      if (m === 0xff) {
        i++;
        continue;
      }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
        i += 2;
        continue;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        return { ext: 'jpg', h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
      }
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

function sane(info: ImageInfo | null): info is ImageInfo {
  return !!info && info.w >= 64 && info.h >= 64 && info.w <= 12000 && info.h <= 12000 && Math.max(info.w / info.h, info.h / info.w) <= 4;
}

/** Mark a cached file as recently used (cleanup goes by modification time). */
async function touch(p: string, file: string): Promise<string> {
  const t = new Date();
  await utimes(p, t, t).catch(() => {});
  return file;
}

async function writeAtomic(file: string, data: Buffer) {
  ensureImageDir();
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}

/** Store an uploaded image. Returns the new file name, or an error message. */
export async function saveUpload(data: Buffer): Promise<{ file: string; w: number; h: number } | { error: string }> {
  if (!data?.length) return { error: 'Empty upload' };
  if (data.length > MAX_UPLOAD_BYTES) return { error: 'Image too large (max 10 MB)' };
  const info = imageInfo(data);
  if (!info) return { error: 'Only JPEG, PNG or WebP images are supported' };
  if (!sane(info)) return { error: 'Image size not supported (min 64px, max 12000px, aspect up to 4:1)' };
  const file = `u-${randomBytes(9).toString('hex')}.${info.ext}`;
  await writeAtomic(path.join(IMAGES_DIR, file), data);
  return { file, w: info.w, h: info.h };
}

async function readInfo(file: string): Promise<ImageInfo | null> {
  const p = imagePath(file);
  if (!p || !existsSync(p)) return null;
  // Headers are near the start, but JPEG EXIF blocks can be large: read up to 512 KB.
  const fh = await open(p, 'r');
  try {
    const buf = Buffer.alloc(512 * 1024);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return imageInfo(buf.subarray(0, bytesRead));
  } finally {
    await fh.close();
  }
}

/** What the room's image option holds for a stock photo: which one, not yet at which size. */
const STOCK_RE = /^picsum-(\d{1,6})\.jpg$/;
const THUMB_LONG_SIDE = 400;
const downloads = new Map<string, Promise<string>>();

/** Download a rated stock photo with this long side (once per size) and return its file name. */
export async function stockImage(id: number, long: number): Promise<string> {
  const photo = PHOTOS.get(id);
  if (!photo) throw new Error('That photo is no longer available — choose another one');
  const file = `picsum-${id}-${long}.jpg`;
  const dest = path.join(IMAGES_DIR, file);
  if (existsSync(dest)) return touch(dest, file);
  let job = downloads.get(file);
  if (!job) {
    job = download(photo, long, dest).then(() => file).finally(() => downloads.delete(file));
    downloads.set(file, job);
  }
  return job;
}

async function download({ id, w, h }: Photo, long: number, dest: string) {
  const k = Math.min(1, long / Math.max(w, h));
  const res = await fetch(`https://picsum.photos/id/${id}/${Math.round(w * k)}/${Math.round(h * k)}.jpg`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`photo download: HTTP ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  const info = imageInfo(data);
  if (!info || info.ext !== 'jpg' || !sane(info)) throw new Error('photo download: not a usable JPEG');
  await writeAtomic(dest, data);
}

/** A small copy of a stock photo for the lobby. Returns its file name. */
export const stockThumb = (id: number) => stockImage(id, THUMB_LONG_SIDE);

// ---------- generated fallback picture (no network needed) ----------

function hsl(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}

/** A colourful seeded abstract picture as PNG: gradient sky, soft discs, wavy hills. */
export function generatePicture(seed: number, W = 1600, H = 1200): Buffer {
  let a = seed >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const baseHue = rnd() * 360;
  const discs = Array.from({ length: 14 }, () => ({
    x: rnd() * W,
    y: rnd() * H * 0.7,
    r: 40 + rnd() * 160,
    c: hsl((baseHue + 60 + rnd() * 240) % 360, 0.75, 0.55 + rnd() * 0.2),
  }));
  const hills = Array.from({ length: 4 }, (_, k) => ({
    base: H * (0.55 + k * 0.1),
    amp: 30 + rnd() * 50,
    freq: (1 + rnd() * 3) / W,
    phase: rnd() * Math.PI * 2,
    c: hsl((baseHue + 150 + k * 25) % 360, 0.55, 0.42 - k * 0.07),
  }));
  const row = W * 3 + 1;
  const raw = Buffer.alloc(row * H);
  for (let y = 0; y < H; y++) {
    raw[y * row] = 0;
    const sky = hsl((baseHue + (y / H) * 60) % 360, 0.6, 0.78 - (y / H) * 0.25);
    for (let x = 0; x < W; x++) {
      let [r, g, b] = sky;
      // checker texture so neighbouring pieces stay distinguishable
      const tex = ((Math.floor(x / 40) + Math.floor(y / 40)) & 1) * 8;
      for (const d of discs) {
        const dist = Math.hypot(x - d.x, y - d.y);
        if (dist < d.r) {
          const k = Math.min(1, (d.r - dist) / 6) * 0.85;
          r += (d.c[0] - r) * k;
          g += (d.c[1] - g) * k;
          b += (d.c[2] - b) * k;
        }
      }
      for (const h of hills) {
        if (y > h.base + Math.sin(x * h.freq * Math.PI * 2 + h.phase) * h.amp) [r, g, b] = h.c;
      }
      const o = y * row + 1 + x * 3;
      raw[o] = Math.max(0, Math.min(255, r + tex));
      raw[o + 1] = Math.max(0, Math.min(255, g + tex));
      raw[o + 2] = Math.max(0, Math.min(255, b + tex));
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function generatedImage(): Promise<string> {
  const seed = Math.floor(Math.random() * 8); // a small fixed set, cached on disk
  const file = `generated-${seed}.png`;
  const dest = path.join(IMAGES_DIR, file);
  if (!existsSync(dest)) await writeAtomic(dest, generatePicture(seed + 1));
  else await touch(dest, file);
  return file;
}

/**
 * Resolve the jigsaw image option to a stored file + its pixel size before setup(). `seen` are the stock photos (ids)
 * the room has already puzzled: a random one is a new one. A stock photo the host picked is for one game only, so
 * "Play again" doesn't deal the same puzzle.
 */
export async function prepareJigsaw(options: Record<string, string | number>, seen: readonly string[] = []): Promise<PrepareResult> {
  ensureImageDir();
  const pieces = Number(options.pieces) || 100;
  let file = String(options.image ?? 'random');
  let notice: string | undefined;
  let stock: number | undefined;
  const picked = STOCK_RE.exec(file);
  if (picked) {
    stock = Number(picked[1]);
    try {
      file = await stockImage(stock, photoSize(pieces));
    } catch (err) {
      console.warn('[images] picked photo failed:', (err as Error).message);
      throw new Error('Couldn’t get that photo right now — try again or choose another one');
    }
  } else if (file === 'random') {
    try {
      stock = pickPhotos(pieces, 1, seen.map(Number))[0].id;
      file = await stockImage(stock, photoSize(pieces));
    } catch (err) {
      console.warn('[images] random photo failed, using generated picture:', (err as Error).message);
      stock = undefined;
      file = await generatedImage();
      notice = 'Couldn’t fetch a random photo right now, so here is a generated picture instead.';
    }
  }
  const info = await readInfo(file);
  if (!info) throw new Error('That image is no longer available — choose another one');
  return {
    options: { ...options, image: file, imageW: info.w, imageH: info.h },
    notice,
    ...(stock !== undefined && { seen: String(stock) }),
    ...(picked && { next: { image: 'random' } }),
  };
}

// ---------- cleanup of unused images ----------

const DAY = 24 * 60 * 60_000;
/** Unreferenced images older than this are deleted. */
export const IMAGE_MAX_AGE_MS = Number(process.env.IMAGE_MAX_AGE_MS) > 0 ? Number(process.env.IMAGE_MAX_AGE_MS) : 3 * DAY;
const CLEANUP_EVERY_MS = 6 * 60 * 60_000;
/** Leftover temp files from interrupted writes. */
const TMP_MAX_AGE_MS = 60 * 60_000;

/** Image file names mentioned by room snapshots on disk (options.image and the jigsaw state's image). */
async function snapshotImages(): Promise<Set<string>> {
  const out = new Set<string>();
  let names: string[] = [];
  try {
    names = await readdir(ROOMS_DIR);
  } catch {
    return out;
  }
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const snap = JSON.parse(await readFile(path.join(ROOMS_DIR, name), 'utf8'));
      for (const v of [snap?.options?.image, snap?.game?.state?.image?.file]) if (typeof v === 'string') out.add(v);
    } catch {
      /* half-written or foreign file: ignore */
    }
  }
  return out;
}

/**
 * Delete images that no live room or snapshot refers to and that have not been written/used for
 * IMAGE_MAX_AGE_MS. `referenced` lists the names live rooms use. Returns the deleted names.
 */
export async function cleanupImages(referenced: Iterable<string>, now = Date.now()): Promise<string[]> {
  const keep = await snapshotImages();
  for (const f of referenced) keep.add(f);
  let names: string[];
  try {
    names = await readdir(IMAGES_DIR);
  } catch {
    return [];
  }
  const deleted: string[] = [];
  for (const name of names) {
    const tmp = name.endsWith('.tmp');
    if (keep.has(name) || (!tmp && !IMAGE_FILE_RE.test(name))) continue;
    const p = path.join(IMAGES_DIR, name);
    try {
      const st = await stat(p);
      if (!st.isFile() || now - st.mtimeMs < (tmp ? TMP_MAX_AGE_MS : IMAGE_MAX_AGE_MS)) continue;
      await unlink(p);
      deleted.push(name);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') console.warn(`[images] could not delete ${name}: ${code ?? err}`);
    }
  }
  if (deleted.length) console.log(`[images] cleanup removed ${deleted.length} unused image(s)`);
  return deleted;
}

/** Run cleanupImages now and every few hours. */
export function startImageCleanup(referenced: () => Iterable<string>) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await cleanupImages(referenced());
    } catch (err) {
      console.error('[images] cleanup failed', err);
    } finally {
      running = false;
    }
  };
  void run();
  setInterval(run, CLEANUP_EVERY_MS).unref();
}
