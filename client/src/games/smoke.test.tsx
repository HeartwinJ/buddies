/**
 * Smoke test: every registered game component mounts (as a seated player and as a spectator) with the
 * initial view its shared module produces, and the GAME_COMPONENTS map matches the registry.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';

vi.mock('../net.ts', async () => (await import('../test/fakeNet.ts')).fakeNetModule);

import { GAME_COMPONENTS } from './index.ts';
import { GAME_BY_ID, GAMES, defaultOptions } from '../../../shared/games/registry.ts';
import { makePlayer, makeRoom } from '../test/fakeNet.ts';
import { renderWithTheme } from '../test/render.tsx';
import type { RoomView } from '../../../shared/protocol.ts';

/** Deterministic PRNG so setups are reproducible. */
function lcg(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** A 2D context that accepts any call/property (happy-dom has no canvas implementation). */
function fakeContext(canvas: HTMLCanvasElement): unknown {
  const store: Record<string | symbol, unknown> = { canvas };
  return new Proxy(store, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === 'measureText') return () => ({ width: 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
      if (k === 'getImageData' || k === 'createImageData') return (_x: number, _y: number, w = 1, h = 1) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h });
      if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern') return () => ({ addColorStop() {} });
      if (k === 'getTransform') return () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, inverse: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) });
      if (k === 'isPointInPath' || k === 'isPointInStroke') return () => false;
      return () => {};
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  });
}

let restoreCanvas: () => void;
beforeAll(() => {
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    return fakeContext(this);
  } as typeof orig;
  // happy-dom has no Path2D either (the jigsaw builds piece outlines with it).
  const hadPath2D = 'Path2D' in globalThis;
  if (!hadPath2D) {
    (globalThis as { Path2D?: unknown }).Path2D = class {
      moveTo() {}
      lineTo() {}
      bezierCurveTo() {}
      quadraticCurveTo() {}
      arc() {}
      rect() {}
      closePath() {}
      addPath() {}
    };
  }
  restoreCanvas = () => {
    HTMLCanvasElement.prototype.getContext = orig;
    if (!hadPath2D) delete (globalThis as { Path2D?: unknown }).Path2D;
  };
});
afterAll(() => restoreCanvas());

function initialRoom(gameId: string, you: string): RoomView {
  const mod = GAME_BY_ID[gameId];
  const n = Math.max(2, mod.meta.minPlayers);
  const players = Array.from({ length: n + 1 }, (_, i) => makePlayer(i + 1));
  const seats = players.slice(0, n).map((p) => p.id);
  const options = defaultOptions(mod.meta);
  const state = mod.setup({ players: seats, options, random: lcg(7) });
  const seated = seats.includes(you);
  return makeRoom({
    you,
    players,
    status: 'playing',
    selectedGame: gameId,
    options,
    game: { id: gameId, seats, view: mod.view(state, seated ? you : null), result: mod.result(state) },
  });
}

function mount(gameId: string, you: string) {
  const room = initialRoom(gameId, you);
  const Component = GAME_COMPONENTS[gameId];
  const nameOf = (id: string) => room.players.find((p) => p.id === id)?.name ?? '?';
  return renderWithTheme(<Component view={room.game!.view} room={room} seats={room.game!.seats} me={room.you} send={vi.fn().mockResolvedValue({ ok: true })} nameOf={nameOf} />);
}

describe('GAME_COMPONENTS', () => {
  it('has exactly one component per registered game', () => {
    expect(Object.keys(GAME_COMPONENTS).sort()).toEqual(GAMES.map((g) => g.meta.id).sort());
  });

  describe.each(GAMES.map((g) => g.meta.id))('%s', (id) => {
    it('mounts for a seated player without throwing or logging errors', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { container, unmount } = mount(id, 'p1');
      await act(async () => {});
      expect(container.querySelector('*')).not.toBeNull();
      expect(errors).not.toHaveBeenCalled();
      unmount();
      errors.mockRestore();
    });

    it('mounts for a spectator', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const spectator = `p${Math.max(2, GAME_BY_ID[id].meta.minPlayers) + 1}`;
      const room = initialRoom(id, spectator);
      expect(room.game!.seats).not.toContain(spectator);
      const { unmount } = mount(id, spectator);
      await act(async () => {});
      expect(errors).not.toHaveBeenCalled();
      unmount();
      errors.mockRestore();
    });
  });
});
