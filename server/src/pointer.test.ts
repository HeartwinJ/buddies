// Live pointer relay (Room.pointer / cleanPointer). Ported from scripts/test-pointer.ts.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  // rooms.ts -> hooks.ts -> images.ts -> paths.ts reads DATA_DIR at import time: never touch ./data.
  const os = require('node:os') as typeof import('node:os');
  const fs = require('node:fs') as typeof import('node:fs');
  const path = require('node:path') as typeof import('node:path');
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'buddies-pointer-'));
});

import { Room, cleanPointer } from './rooms.ts';
import { LIMITS } from '../../shared/protocol.ts';

// A fake Socket.IO server that records pointer relays with their routing.
const sent: { to: string; except?: string; data: any }[] = [];
const target = (to: string, except?: string): any => ({
  except: (x: string) => target(to, x),
  emit: (ev: string, data: unknown) => {
    if (ev === 'pointer:move') sent.push({ to, except, data });
    return true;
  },
});
const io = { to: (to: string) => target(to), sockets: { sockets: new Map() } } as any;

describe('Room.pointer relay', () => {
  const room = new Room('TEST', io, { onEmpty: () => {} });
  let p1: string;
  let p2: string;
  let spectator: string;

  beforeAll(async () => {
    room.addSocket('alice', 'Alice', 's1');
    room.addSocket('bob', 'Bob', 's2');
    room.addSocket('carol', 'Carol', 's3');
  });
  afterAll(() => room.dispose());

  it('no relay outside a game', () => {
    expect(room.pointer('alice', { s: 'board', pos: [0.5, 0.5] }, 0)).toBeNull();
  });

  it('tic-tac-toe seats two players', async () => {
    room.select('tictactoe', {});
    expect(await room.start()).toBeNull();
    const seats = room.game!.seats;
    expect(seats).toHaveLength(2);
    [p1, p2] = seats;
    spectator = ['alice', 'bob', 'carol'].find((id) => !seats.includes(id))!;
  });

  describe('relay + routing', () => {
    it('seated player pointer is relayed with sender id and cell', () => {
      sent.length = 0;
      const r = room.pointer(p1, { s: 'board', c: '4', pos: [0.25, 0.75] }, 1000);
      expect(r).not.toBeNull();
      expect(r!.p).toBe(p1);
      expect(r!.c).toBe('4');
      expect(r!.pos![0]).toBe(0.25);
    });
    it('sent to the room except the sender', () => {
      expect(sent).toHaveLength(1);
      expect(sent[0].to).toBe(room.channel);
      expect(sent[0].except).toBe(room.personal(p1));
    });
    it('spectators cannot share a pointer', () => {
      expect(room.pointer(spectator, { s: 'board', pos: [0.5, 0.5] }, 5000)).toBeNull();
    });
    it('malformed messages from seated players are dropped', () => {
      expect(room.pointer(p1, { s: '' } as any, 6000)).toBeNull();
    });
  });

  describe('throttle: one move per LIMITS.pointerMinMs per player', () => {
    const t = 10_000;
    it('first move passes', () => expect(room.pointer(p2, { s: 'board', pos: [0.1, 0.1] }, t)).not.toBeNull());
    it('move within the throttle window is dropped', () =>
      expect(room.pointer(p2, { s: 'board', pos: [0.2, 0.2] }, t + 10)).toBeNull());
    it('move after the window passes', () =>
      expect(room.pointer(p2, { s: 'board', pos: [0.3, 0.3] }, t + LIMITS.pointerMinMs)).not.toBeNull());
    it('hide passes immediately', () =>
      expect(room.pointer(p2, { s: 'board', pos: null }, t + LIMITS.pointerMinMs + 1)).not.toBeNull());
    it('repeated hide is dropped', () =>
      expect(room.pointer(p2, { s: 'board', pos: null }, t + LIMITS.pointerMinMs + 2)).toBeNull());
    it('hide does not reset the move throttle', () =>
      expect(room.pointer(p2, { s: 'board', pos: [0.4, 0.4] }, t + LIMITS.pointerMinMs + 3)).toBeNull());
    it('spam is throttled', () => {
      // ~1 s of a client spamming at 1 kHz relays at most 1000 / pointerMinMs + 1 moves.
      let n = 0;
      for (let k = 0; k < 1000; k++) if (room.pointer(p1, { s: 'board', pos: [k / 1000, 0.5] }, 20_000 + k)) n++;
      expect(n).toBeLessThanOrEqual(1000 / LIMITS.pointerMinMs + 1);
      expect(n).toBeGreaterThanOrEqual(1000 / LIMITS.pointerMinMs - 1);
    });
  });

  it('game state and revision are unchanged by pointers', () => {
    const before = JSON.stringify(room.game!.state);
    const rev = room.revision;
    room.pointer(p1, { s: 'board', pos: [0.9, 0.9] }, 50_000);
    expect(JSON.stringify(room.game!.state)).toBe(before);
    expect(room.revision).toBe(rev);
  });
});

describe('cleanPointer validation', () => {
  it('coordinates are clamped to 0..1', () => expect(cleanPointer({ s: 'board', pos: [1.7, -3] })?.pos).toEqual([1, 0]));
  it('coordinates are rounded to 4 decimals', () =>
    expect(cleanPointer({ s: 'board', pos: [0.123456, 0.5] })?.pos?.[0]).toBe(0.1235));
  it('non-finite coordinates are rejected', () => {
    expect(cleanPointer({ s: 'board', pos: [NaN, 0] })).toBeNull();
    expect(cleanPointer({ s: 'board', pos: [0, Infinity] })).toBeNull();
    expect(cleanPointer({ s: 'board', pos: ['0.5', 0] })).toBeNull();
  });
  it('malformed position is rejected', () => {
    expect(cleanPointer({ s: 'board', pos: [0, 0, 0] })).toBeNull();
    expect(cleanPointer({ s: 'board', pos: 'x' })).toBeNull();
    expect(cleanPointer({ s: 'board' })).toBeNull();
  });
  it('overlong surface is rejected', () => expect(cleanPointer({ s: 'x'.repeat(41), pos: null })).toBeNull());
  it('non-string surface is rejected', () => expect(cleanPointer({ s: 5, pos: null })).toBeNull());
  it('odd cell keys are rejected', () => {
    expect(cleanPointer({ s: 'board', c: '<img>', pos: [0, 0] })).toBeNull();
    expect(cleanPointer({ s: 'board', c: 4, pos: [0, 0] })).toBeNull();
  });
  it('game hover keys are kept', () => expect(cleanPointer({ s: 'board', k: 'h12', pos: [0, 0] })?.k).toBe('h12'));
  it('odd game hover keys are rejected', () => expect(cleanPointer({ s: 'board', k: 'a b', pos: [0, 0] })).toBeNull());
  it('player-named surfaces and taps are accepted', () =>
    expect(cleanPointer({ s: 'sea:Ab-_9', c: '42', pos: [0, 0], tap: true })?.tap).toBe(true));
  it('tap is dropped on a hide and when not exactly true', () => {
    expect(cleanPointer({ s: 'board', pos: null, tap: true })).toEqual({ s: 'board', pos: null });
    expect(cleanPointer({ s: 'board', pos: [0, 0], tap: 1 })).toEqual({ s: 'board', pos: [0, 0] });
  });
  it('unknown fields (incl. a spoofed sender) are stripped', () => {
    const extra = cleanPointer({ s: 'board', pos: [0, 0], evil: 'x', p: 'someone' } as any) as any;
    expect(extra).toBeTruthy();
    expect(extra).not.toHaveProperty('evil');
    expect(extra).not.toHaveProperty('p');
  });
  it('non-objects are rejected', () => {
    expect(cleanPointer(null)).toBeNull();
    expect(cleanPointer('x')).toBeNull();
  });
});
