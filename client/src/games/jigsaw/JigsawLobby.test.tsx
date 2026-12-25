import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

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
let fetchMock: Mock<(url: string, init?: RequestInit) => Promise<Response>>;
let photosMock: Mock<(url: string, init?: RequestInit) => Promise<Response>>;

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
  photosMock = vi.fn(async () => new Response(JSON.stringify({ photos: [11, 12, 13, 14, 15, 16] })));
  // Uploads go to fetchMock, the lobby's photo choice to photosMock.
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (url.startsWith('/api/jigsaw/photos') ? photosMock(url, init) : fetchMock(url, init)));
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
    expect(screen.getByText('Surprise photo')).toBeInTheDocument();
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
    const random = screen.getByRole('button', { name: /Surprise us/ });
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
    expect(screen.getByRole('button', { name: /Surprise us/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByAltText('Chosen puzzle photo')).toBeInTheDocument();
  });

  it('downscales the picked photo to a JPEG, uploads it and selects it', async () => {
    let finish!: () => void;
    const { input, setOptions } = mount({ setOptions: () => new Promise<void>((r) => (finish = r)) });
    await pick(input!);
    // Busy while the upload is in flight.
    expect(screen.getByRole('button', { name: 'Uploading…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Surprise us/ })).toBeDisabled();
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

describe('choosing a stock photo', () => {
  const choices = () => within(screen.getByRole('group', { name: 'Pick a photo' }));
  const settle = () => act(async () => {});
  const asked = (n: number) => new URLSearchParams(String(photosMock.mock.calls[n][0]).split('?')[1]);

  it('offers the host six photos for this room and piece count, and selects the one clicked', async () => {
    const { setOptions } = mount();
    expect(choices().queryAllByRole('button')).toHaveLength(0); // placeholders while loading
    await settle();
    expect(choices().getAllByRole('button')).toHaveLength(6);
    expect(asked(0).get('pieces')).toBe('100');
    expect(asked(0).get('room')).toBe(makeRoom().code);
    fireEvent.click(screen.getByRole('button', { name: 'Photo 2' }));
    expect(setOptions).toHaveBeenCalledWith({ image: 'picsum-12.jpg' });
  });

  it('marks the picked photo, and shows it on its own once it is not among the six', async () => {
    mount({ image: 'picsum-12.jpg' });
    await settle();
    expect(screen.getByRole('button', { name: 'Photo 2' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Surprise us/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: /Upload photo/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByAltText('Chosen puzzle photo')).not.toBeInTheDocument();

    photosMock.mockResolvedValueOnce(new Response(JSON.stringify({ photos: [21, 22, 23, 24, 25, 26] })));
    fireEvent.click(screen.getByRole('button', { name: /Shuffle/ }));
    await settle();
    expect(asked(1).get('not')).toBe('11,12,13,14,15,16');
    expect(screen.getByAltText('Chosen puzzle photo')).toHaveAttribute('src', '/api/jigsaw/thumbs/12');
  });

  it('asks again when the piece count changes', async () => {
    const room = (pieces: number) => <JigsawLobby room={makeRoom({ selectedGame: 'jigsaw', options: { pieces } })} isHost setOptions={async () => {}} />;
    const { rerender } = renderWithTheme(room(48));
    rerender(room(1000)); // before the first answer, which is then ignored
    await settle();
    expect(photosMock).toHaveBeenCalledTimes(2);
    expect(asked(1).get('pieces')).toBe('1000');
    expect(choices().getAllByRole('button')).toHaveLength(6);
  });

  it('says so when they cannot be loaded, and tries again', async () => {
    photosMock.mockResolvedValueOnce(new Response('', { status: 500 }));
    mount();
    await settle();
    expect(screen.getByText(/Couldn’t load photos/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }));
    await settle();
    expect(choices().getAllByRole('button')).toHaveLength(6);
  });

  it('photo number 0 is a photo like any other', () => {
    mount({ isHost: false, image: 'picsum-0.jpg' });
    expect(screen.getByText('Picked by the host')).toBeInTheDocument();
    expect(screen.getByAltText('Chosen puzzle photo')).toHaveAttribute('src', '/api/jigsaw/thumbs/0');
  });

  it('guests see the picked photo but not the choice', async () => {
    mount({ isHost: false, image: 'picsum-12.jpg' });
    await settle();
    expect(photosMock).not.toHaveBeenCalled();
    expect(screen.getByText('Picked by the host')).toBeInTheDocument();
    expect(screen.getByAltText('Chosen puzzle photo')).toHaveAttribute('src', '/api/jigsaw/thumbs/12');
  });
});
