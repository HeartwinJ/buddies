// server/src/images.ts: header sniffing, uploads, the generated fallback picture, jigsaw preparation, cleanup.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { DATA } = vi.hoisted(() => {
  const os = require('node:os') as typeof import('node:os');
  const fs = require('node:fs') as typeof import('node:fs');
  const p = require('node:path') as typeof import('node:path');
  const DATA = fs.mkdtempSync(p.join(os.tmpdir(), 'buddies-images-'));
  process.env.DATA_DIR = DATA;
  delete process.env.IMAGE_MAX_AGE_MS;
  return { DATA };
});

import {
  IMAGE_FILE_RE,
  IMAGE_MAX_AGE_MS,
  MAX_UPLOAD_BYTES,
  cleanupImages,
  ensureImageDir,
  generatePicture,
  imageInfo,
  imagePath,
  prepareJigsaw,
  saveUpload,
  startImageCleanup,
  stockImage,
  stockThumb,
} from './images.ts';
import { PHOTOS, photosFor } from './photos.ts';
import { IMAGES_DIR, ROOMS_DIR } from './paths.ts';

// ---------- synthetic headers ----------

function png(w: number, h: number): Buffer {
  const b = Buffer.alloc(40);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12, 'latin1');
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

function jpeg(w: number, h: number, { app = true, fill = false } = {}): Buffer {
  const parts: number[] = [0xff, 0xd8];
  if (fill) parts.push(0xff, 0xff); // fill byte before a marker
  if (app) parts.push(0xff, 0xe0, 0x00, 0x10, ...Array(14).fill(0)); // APP0 segment, skipped
  parts.push(0xff, 0xc4, 0x00, 0x04, 0, 0); // DHT (0xc4) is not a frame marker
  parts.push(0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, ...Array(12).fill(0));
  return Buffer.from(parts);
}

function webp(kind: 'VP8 ' | 'VP8L' | 'VP8X' | 'ABCD', w: number, h: number): Buffer {
  const b = Buffer.alloc(40);
  b.write('RIFF', 0, 'latin1');
  b.writeUInt32LE(32, 4);
  b.write('WEBP', 8, 'latin1');
  b.write(kind, 12, 'latin1');
  if (kind === 'VP8 ') {
    b.writeUInt16LE(w, 26);
    b.writeUInt16LE(h, 28);
  } else if (kind === 'VP8L') {
    b.writeUInt32LE(((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14), 21);
  } else if (kind === 'VP8X') {
    b.writeUIntLE(w - 1, 24, 3);
    b.writeUIntLE(h - 1, 27, 3);
  }
  return b;
}

const old = (p: string, ageMs: number) => {
  const t = new Date(Date.now() - ageMs);
  utimesSync(p, t, t);
};

beforeEach(() => {
  rmSync(IMAGES_DIR, { recursive: true, force: true });
  rmSync(ROOMS_DIR, { recursive: true, force: true });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('paths', () => {
  it('images live under the temp DATA_DIR', () => expect(IMAGES_DIR).toBe(path.join(DATA, 'images')));
});

describe('imageInfo', () => {
  it('PNG', () => expect(imageInfo(png(800, 600))).toEqual({ ext: 'png', w: 800, h: 600 }));
  it('JPEG (walks segments to the frame header)', () => {
    expect(imageInfo(jpeg(1024, 768))).toEqual({ ext: 'jpg', w: 1024, h: 768 });
    expect(imageInfo(jpeg(300, 200, { app: false, fill: true }))).toEqual({ ext: 'jpg', w: 300, h: 200 });
  });
  it('JPEG skips standalone markers and junk bytes', () => {
    const b = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xd0, 0x00, 0xff, 0x01]), jpeg(100, 90).subarray(2)]);
    expect(imageInfo(b)).toEqual({ ext: 'jpg', w: 100, h: 90 });
  });
  it('JPEG without a frame header', () => expect(imageInfo(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, ...Array(40).fill(0)]))).toBeNull());
  it('WebP lossy / lossless / extended', () => {
    expect(imageInfo(webp('VP8 ', 640, 480))).toEqual({ ext: 'webp', w: 640, h: 480 });
    expect(imageInfo(webp('VP8L', 641, 481))).toEqual({ ext: 'webp', w: 641, h: 481 });
    expect(imageInfo(webp('VP8X', 5000, 3000))).toEqual({ ext: 'webp', w: 5000, h: 3000 });
  });
  it('unknown WebP chunk, short or foreign data', () => {
    expect(imageInfo(webp('ABCD', 10, 10))).toBeNull();
    expect(imageInfo(Buffer.alloc(10))).toBeNull();
    expect(imageInfo(Buffer.from('GIF89a'.padEnd(40, '\0')))).toBeNull();
  });
});

describe('imagePath', () => {
  it('accepts store names only', () => {
    expect(imagePath('u-abc123.png')).toBe(path.join(IMAGES_DIR, 'u-abc123.png'));
    expect(imagePath('picsum-12.jpg')).not.toBeNull();
    for (const bad of ['../x.png', 'a/b.png', 'X.png', 'a.gif', '.png', `${'a'.repeat(65)}.png`, 'a.png.tmp']) {
      expect(imagePath(bad)).toBeNull();
    }
    expect(IMAGE_FILE_RE.test('generated-3.png')).toBe(true);
  });
});

describe('saveUpload', () => {
  it('rejects empty, oversized, unknown and odd-sized images', async () => {
    expect(await saveUpload(Buffer.alloc(0))).toEqual({ error: 'Empty upload' });
    expect(await saveUpload(undefined as any)).toEqual({ error: 'Empty upload' });
    expect(await saveUpload(Buffer.alloc(MAX_UPLOAD_BYTES + 1))).toEqual({ error: 'Image too large (max 10 MB)' });
    expect(await saveUpload(Buffer.from('hello world, definitely not an image'))).toEqual({ error: 'Only JPEG, PNG or WebP images are supported' });
    const sizeErr = { error: 'Image size not supported (min 64px, max 12000px, aspect up to 4:1)' };
    expect(await saveUpload(png(63, 100))).toEqual(sizeErr);
    expect(await saveUpload(png(12001, 4000))).toEqual(sizeErr);
    expect(await saveUpload(png(1000, 200))).toEqual(sizeErr);
    expect(existsSync(IMAGES_DIR) ? readdirSync(IMAGES_DIR) : []).toEqual([]);
  });

  it('stores a valid image under a random name', async () => {
    const data = jpeg(400, 300);
    const r = await saveUpload(data);
    expect(r).toMatchObject({ w: 400, h: 300 });
    const file = (r as { file: string }).file;
    expect(file).toMatch(/^u-[0-9a-f]{18}\.jpg$/);
    expect(readFileSync(imagePath(file)!)).toEqual(data);
    expect(readdirSync(IMAGES_DIR)).toEqual([file]); // no leftover temp file
    const r2 = (await saveUpload(data)) as { file: string };
    expect(r2.file).not.toBe(file);
  });
});

describe('generatePicture', () => {
  it('produces a valid PNG of the requested size, deterministic per seed', () => {
    const a = generatePicture(1, 96, 64);
    expect(imageInfo(a)).toEqual({ ext: 'png', w: 96, h: 64 });
    expect(generatePicture(1, 96, 64).equals(a)).toBe(true);
    expect(generatePicture(2, 96, 64).equals(a)).toBe(false);
  });
});

// ---------- network-backed stock photos (fetch is stubbed; never hits the network) ----------

function stubFetch(photo: Buffer | null, status = 200) {
  const fetch = vi.fn(async (_url: string) => new Response(photo ? new Uint8Array(photo) : null, { status }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('stockImage', () => {
  // A 5000 × 3334 original.
  const id = 1016;
  const { w, h } = PHOTOS.get(id)!;

  it('downloads a photo at the size asked for, then serves it from the cache', async () => {
    const fetch = stubFetch(jpeg(2000, 1500));
    expect(await stockImage(id, 2000)).toBe(`picsum-${id}-2000.jpg`);
    const k = 2000 / Math.max(w, h);
    expect(fetch).toHaveBeenCalledWith(`https://picsum.photos/id/${id}/${Math.round(w * k)}/${Math.round(h * k)}.jpg`, expect.anything());
    expect(existsSync(path.join(IMAGES_DIR, `picsum-${id}-2000.jpg`))).toBe(true);
    expect(await stockImage(id, 2000)).toBe(`picsum-${id}-2000.jpg`);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await stockThumb(id)).toBe(`picsum-${id}-400.jpg`);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('downloads once for several people at the same time', async () => {
    const fetch = stubFetch(jpeg(400, 300));
    await Promise.all([stockThumb(id), stockThumb(id), stockThumb(id)]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('fails on photos not in the list, HTTP errors and bad downloads, and can be tried again', async () => {
    await expect(stockImage(999_999, 400)).rejects.toThrow('no longer available');
    stubFetch(null, 404);
    await expect(stockImage(id, 400)).rejects.toThrow('photo download: HTTP 404');
    stubFetch(png(100, 100));
    await expect(stockImage(id, 400)).rejects.toThrow('photo download: not a usable JPEG');
    stubFetch(jpeg(400, 300));
    expect(await stockImage(id, 400)).toBe(`picsum-${id}-400.jpg`);
  });
});

describe('prepareJigsaw', () => {
  it('resolves a stored image to its size', async () => {
    const r = (await saveUpload(png(300, 200))) as { file: string };
    const out = await prepareJigsaw({ image: r.file, pieces: 100 });
    expect(out).toEqual({ options: { image: r.file, pieces: 100, imageW: 300, imageH: 200 }, notice: undefined });
  });

  it('refuses a missing or invalid image', async () => {
    await expect(prepareJigsaw({ image: 'u-gone.png' })).rejects.toThrow('That image is no longer available');
    await expect(prepareJigsaw({ image: '../etc/passwd' })).rejects.toThrow('no longer available');
  });

  it('random uses a stock photo that suits the piece count, and reports it as seen', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    stubFetch(jpeg(800, 600));
    const [first, second] = photosFor(1000).map((p) => p.id);
    const out = await prepareJigsaw({ pieces: 1000 });
    expect(out.options).toEqual({ pieces: 1000, image: `picsum-${first}-2600.jpg`, imageW: 800, imageH: 600 });
    expect(out).toMatchObject({ seen: String(first), notice: undefined });
    expect(out.next).toBeUndefined();
    expect((await prepareJigsaw({ pieces: 1000 }, [String(first)])).seen).toBe(String(second));
    expect((await prepareJigsaw({})).options.image).toBe(`picsum-${photosFor(100)[0].id}-2000.jpg`);
  });

  it('a picked stock photo is used once', async () => {
    stubFetch(jpeg(800, 600));
    const out = await prepareJigsaw({ image: 'picsum-1016.jpg', pieces: 24 }, ['1016']);
    expect(out.options.image).toBe('picsum-1016-2000.jpg');
    expect(out).toMatchObject({ seen: '1016', next: { image: 'random' } });
  });

  it('refuses the start when a picked photo cannot be fetched', async () => {
    stubFetch(null, 503);
    await expect(prepareJigsaw({ image: 'picsum-1016.jpg' })).rejects.toThrow('Couldn’t get that photo right now');
  });

  it('random falls back to a cached generated picture when the network fails', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    // Pre-seed the generated file so the test does not render a full 1600x1200 picture.
    mkdirSync(IMAGES_DIR, { recursive: true });
    writeFileSync(path.join(IMAGES_DIR, 'generated-0.png'), generatePicture(1, 160, 120));
    const out = await prepareJigsaw({ image: 'random' });
    expect(out.options).toMatchObject({ image: 'generated-0.png', imageW: 160, imageH: 120 });
    expect(out.notice).toMatch(/generated picture/);
    expect(out.seen).toBeUndefined();
  });

  it('renders the generated picture when it is not cached yet', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const out = await prepareJigsaw({ image: 'random' });
    expect(out.options).toMatchObject({ image: 'generated-7.png', imageW: 1600, imageH: 1200 });
  }, 30_000);
});

// ---------- cleanup ----------

describe('cleanupImages', () => {
  const put = (name: string, ageMs: number) => {
    mkdirSync(IMAGES_DIR, { recursive: true });
    const p = path.join(IMAGES_DIR, name);
    writeFileSync(p, 'x');
    old(p, ageMs);
    return p;
  };

  it('returns [] without an images dir', async () => expect(await cleanupImages([])).toEqual([]));

  it('deletes old unreferenced images and stale temp files only', async () => {
    const DAY = 86_400_000;
    expect(IMAGE_MAX_AGE_MS).toBe(3 * DAY);
    put('u-old.png', 4 * DAY);
    put('u-young.png', 1 * DAY);
    put('u-live.png', 4 * DAY);
    put('u-snap.png', 4 * DAY);
    put('u-snapstate.jpg', 4 * DAY);
    put('u-old.png.abcd.tmp', 2 * 3_600_000);
    put('u-new.png.abcd.tmp', 60_000);
    put('README', 10 * DAY);
    mkdirSync(path.join(IMAGES_DIR, 'u-dir.png'));
    old(path.join(IMAGES_DIR, 'u-dir.png'), 10 * DAY);
    mkdirSync(ROOMS_DIR, { recursive: true });
    writeFileSync(path.join(ROOMS_DIR, 'AAAA.json'), JSON.stringify({ options: { image: 'u-snap.png' } }));
    writeFileSync(path.join(ROOMS_DIR, 'BBBB.json'), JSON.stringify({ game: { state: { image: { file: 'u-snapstate.jpg' } } } }));
    writeFileSync(path.join(ROOMS_DIR, 'CCCC.json'), '{broken');
    writeFileSync(path.join(ROOMS_DIR, 'other.txt'), 'u-old.png');

    const deleted = await cleanupImages(['u-live.png']);
    expect(deleted.sort()).toEqual(['u-old.png', 'u-old.png.abcd.tmp']);
    expect(readdirSync(IMAGES_DIR).sort()).toEqual(
      ['README', 'u-dir.png', 'u-live.png', 'u-new.png.abcd.tmp', 'u-snap.png', 'u-snapstate.jpg', 'u-young.png'].sort(),
    );
  });

  it('skips files that vanish, and warns about ones it cannot read', async () => {
    mkdirSync(IMAGES_DIR, { recursive: true });
    symlinkSync(path.join(IMAGES_DIR, 'nowhere.png'), path.join(IMAGES_DIR, 'u-gone.png'));
    symlinkSync(path.join(IMAGES_DIR, 'u-loop.png'), path.join(IMAGES_DIR, 'u-loop.png'));
    expect(await cleanupImages([], Date.now() + IMAGE_MAX_AGE_MS + 1000)).toEqual([]);
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith('[images] could not delete u-loop.png: ELOOP');
  });

  it('uses the given clock', async () => {
    put('u-a.png', 0);
    expect(await cleanupImages([], Date.now() + IMAGE_MAX_AGE_MS + 1000)).toEqual(['u-a.png']);
  });
});

describe('startImageCleanup', () => {
  it('runs now and every 6 hours; errors are logged', async () => {
    vi.useFakeTimers({ toFake: ['setInterval'] });
    mkdirSync(IMAGES_DIR, { recursive: true });
    const a = path.join(IMAGES_DIR, 'u-a.png');
    writeFileSync(a, 'x');
    old(a, 10 * 86_400_000);
    let fail = false;
    startImageCleanup(() => {
      if (fail) throw new Error('boom');
      return [];
    });
    await vi.waitFor(() => expect(existsSync(a)).toBe(false), { interval: 5 });
    const b = path.join(IMAGES_DIR, 'u-b.png');
    writeFileSync(b, 'x');
    old(b, 10 * 86_400_000);
    vi.advanceTimersByTime(6 * 60 * 60_000);
    await vi.waitFor(() => expect(existsSync(b)).toBe(false), { interval: 5 });
    fail = true;
    vi.advanceTimersByTime(6 * 60 * 60_000);
    await vi.waitFor(() => expect(console.error).toHaveBeenCalledWith('[images] cleanup failed', expect.any(Error)), { interval: 5 });
  });
});

describe('ensureImageDir', () => {
  it('creates the directory', () => {
    ensureImageDir();
    expect(existsSync(IMAGES_DIR)).toBe(true);
  });
});
