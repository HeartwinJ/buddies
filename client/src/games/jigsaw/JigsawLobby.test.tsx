import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

vi.mock('../../ui.ts', () => ({ toast: vi.fn() }));

import { makeRoom } from '../../test/fakeNet.ts';
import { renderWithTheme } from '../../test/render.tsx';
import { toast } from '../../ui.ts';
import { callsOf, ctxOf, FakeImage, installFakeCanvas } from './fakeCanvas.test.helpers.ts';
import { JigsawLobby } from './JigsawLobby.tsx';

let restoreCanvas: () => void;
beforeAll(() => {
  restoreCanvas = installFakeCanvas();
});
afterAll(() => restoreCanvas());

const origToBlob = HTMLCanvasElement.prototype.toBlob;
const origCreate = URL.createObjectURL;
const origRevoke = URL.revokeObjectURL;
let canvases: HTMLCanvasElement[] = [];
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.mocked(toast).mockClear();
  canvases = [];
  FakeImage.all = [];
  HTMLCanvasElement.prototype.toBlob = function (this: HTMLCanvasElement, cb: BlobCallback, type?: string) {
    canvases.push(this);
    cb(new Blob(['jpeg'], { type }));
  };
  URL.createObjectURL = vi.fn(() => 'blob:photo');
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 4800, height: 2400 })));
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ file: 'abc.jpg' }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  HTMLCanvasElement.prototype.toBlob = origToBlob;
  URL.createObjectURL = origCreate;
  URL.revokeObjectURL = origRevoke;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mount(opts: { isHost?: boolean; image?: string; setOptions?: (p: Record<string, string | number>) => Promise<void> } = {}) {
  const setOptions = vi.fn(opts.setOptions ?? (async () => {}));
  const room = makeRoom({ selectedGame: 'jigsaw', options: opts.image ? { image: opts.image } : {} });
  const utils = renderWithTheme(<JigsawLobby room={room} isHost={opts.isHost ?? true} setOptions={setOptions} />);
  const input = utils.container.querySelector<HTMLInputElement>('input[type=file]');
  return { ...utils, setOptions, input };
}

const photo = () => new File(['raw'], 'me.png', { type: 'image/png' });
async function pick(input: HTMLInputElement, file: File | null = photo()) {
  await act(async () => {
    fireEvent.change(input, { target: { files: file ? [file] : null } });
  });
}

describe('JigsawLobby', () => {
  it('guests see which kind of picture was chosen', () => {
    mount({ isHost: false });
    expect(screen.getByText('Random photo')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByAltText('Chosen puzzle photo')).not.toBeInTheDocument();
  });

  it('guests see the uploaded photo', () => {
    mount({ isHost: false, image: 'abc.jpg' });
    expect(screen.getByText('Uploaded photo')).toBeInTheDocument();
    expect(screen.getByAltText('Chosen puzzle photo')).toHaveAttribute('src', '/api/images/abc.jpg');
  });

  it('the host picks random or opens the file picker', () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    const { setOptions } = mount();
    const random = screen.getByRole('button', { name: /Random photo/ });
    expect(random).toHaveAttribute('aria-pressed', 'true');
    expect(random).toHaveClass('on');
    fireEvent.click(random);
    expect(setOptions).toHaveBeenCalledWith({ image: 'random' });
    const upload = screen.getByRole('button', { name: /Upload photo/ });
    expect(upload).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(upload);
    expect(click).toHaveBeenCalled();
  });

  it('with an uploaded photo the host can change it', () => {
    mount({ image: 'abc.jpg' });
    expect(screen.getByRole('button', { name: /Change photo/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Random photo/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByAltText('Chosen puzzle photo')).toBeInTheDocument();
  });

  it('downscales the picked photo to a JPEG, uploads it and selects it', async () => {
    let finish!: () => void;
    const { input, setOptions } = mount({ setOptions: () => new Promise<void>((r) => (finish = r)) });
    await pick(input!);
    // Busy while the upload is in flight.
    expect(screen.getByRole('button', { name: 'Uploading…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Random photo/ })).toBeDisabled();
    expect(setOptions).toHaveBeenCalledWith({ image: 'abc.jpg' });
    await act(async () => finish());
    expect(screen.getByRole('button', { name: /Upload photo/ })).toBeEnabled();
    expect(input!.value).toBe('');

    const cv = canvases[0];
    expect([cv.width, cv.height]).toEqual([2400, 1200]);
    expect(callsOf(ctxOf(cv), 'drawImage')[0]).toEqual([{ width: 4800, height: 2400 }, 0, 0, 2400, 1200]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/images');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'image/jpeg' });
    expect(init.body).toBeInstanceOf(Blob);
    expect(toast).not.toHaveBeenCalled();
  });

  it('small photos are not upscaled', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 800, height: 600 })));
    const { input } = mount();
    await pick(input!);
    expect([canvases[0].width, canvases[0].height]).toEqual([800, 600]);
  });

  it('falls back to decoding through an <img> when createImageBitmap fails', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    vi.stubGlobal('createImageBitmap', vi.fn(async () => Promise.reject(new Error('unsupported'))));
    vi.stubGlobal('Image', FakeImage);
    const { input, setOptions } = mount();
    await pick(input!);
    const img = FakeImage.all[0];
    expect(img.src).toBe('blob:photo');
    expect(img.decode).toHaveBeenCalled();
    expect([canvases[0].width, canvases[0].height]).toEqual([1600, 1200]);
    expect(callsOf(ctxOf(canvases[0]), 'drawImage')[0][0]).toBe(img);
    expect(setOptions).toHaveBeenCalledWith({ image: 'abc.jpg' });
    // The object URL is released a moment later.
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo');
  });

  it('reports unreadable images', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 0, height: 0 })));
    const { input, setOptions } = mount();
    await pick(input!);
    expect(toast).toHaveBeenCalledWith('Could not read that image');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(setOptions).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Upload photo/ })).toBeEnabled();
  });

  it('reports images that cannot be encoded', async () => {
    HTMLCanvasElement.prototype.toBlob = (cb: BlobCallback) => cb(null);
    const { input } = mount();
    await pick(input!);
    expect(toast).toHaveBeenCalledWith('Could not encode the image');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports the server error, or the status when there is none', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Image too large' }), { status: 413 }));
    const { input, setOptions } = mount();
    await pick(input!);
    expect(toast).toHaveBeenLastCalledWith('Image too large');
    fetchMock.mockResolvedValueOnce(new Response('oops', { status: 500 }));
    await pick(input!);
    expect(toast).toHaveBeenLastCalledWith('Upload failed (500)');
    // 200 without a file name is a failure too.
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }));
    await pick(input!);
    expect(toast).toHaveBeenLastCalledWith('Upload failed (200)');
    expect(setOptions).not.toHaveBeenCalled();
  });

  it('non-Error failures get a generic message', async () => {
    const { input } = mount({ setOptions: () => Promise.reject('nope') });
    await pick(input!);
    expect(toast).toHaveBeenCalledWith('Upload failed');
  });

  it('an upload finishing after the lobby closed is harmless', async () => {
    let finish!: () => void;
    const { input, unmount } = mount({ setOptions: () => new Promise<void>((r) => (finish = r)) });
    await pick(input!);
    unmount();
    await act(async () => finish());
    expect(toast).not.toHaveBeenCalled();
  });

  it('cancelling the file picker does nothing', async () => {
    const { input } = mount();
    await pick(input!, null);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Upload photo/ })).toBeEnabled();
  });
});
