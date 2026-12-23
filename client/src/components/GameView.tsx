import { useEffect, useRef, type ReactNode } from 'react';
import { ActionIcon, Badge, Button, Indicator, Paper, Tooltip } from '@mantine/core';
import { IconArrowBackUp, IconFlag, IconMaximize, IconMessageCircle, IconMinimize, IconVolume, IconVolumeOff } from '@tabler/icons-react';
import { confirmAction } from './Confirm.tsx';
import type { Ack, RoomView } from '../../../shared/protocol.ts';
import { GAME_BY_ID } from '../../../shared/games/registry.ts';
import { canManage } from '../../../shared/roles.ts';
import { GAME_COMPONENTS } from '../games/index.ts';
import { act, backToLobby, rematch, socket } from '../net.ts';
import { play, useMuted } from '../sound.ts';
import { toast } from '../ui.ts';
import { HowToButton } from './HowToPlay.tsx';
import { TurnTimer } from '../games/common.tsx';
import type { TurnClockView } from '../../../shared/games/turntimer.ts';
import './game-view.css';

function resign(): Promise<Ack> {
  return new Promise((resolve) =>
    socket.timeout(8000).emit('room:resign', (err: unknown, r: Ack) =>
      resolve(err ? { ok: false, error: 'Server did not respond' } : r),
    ),
  );
}

const CONFETTI = Array.from({ length: 18 }, (_, i) => i);

export interface FocusControls {
  /** Full-screen mode: the room's top bar and side panel are hidden. */
  on: boolean;
  toggle: () => void;
  openChat: () => void;
  unread: number;
  /** Room controls that go into the game's bar in full screen, as the top bar is hidden then. */
  extra?: ReactNode;
}

export function GameView({ room, focus }: { room: RoomView; focus?: FocusControls }) {
  const game = room.game!;
  const meta = GAME_BY_ID[game.id]?.meta;
  const Component = GAME_COMPONENTS[game.id];
  const isHost = canManage(room, room.you);
  const seated = game.seats.includes(room.you);
  const nameOf = (id: string) => room.players.find((p) => p.id === id)?.name ?? '?';
  const [muted, setMuted] = useMuted();
  // Generic resign: only for head-to-head games (co-op / join-mid-game games like the jigsaw never offer it).
  const canResign = seated && room.status === 'playing' && game.seats.length === 2 && !meta?.joinMidGame;

  // Remount the game component on each rematch so per-round UI state and sound baselines reset.
  const round = useRef(0);
  const lastStatus = useRef(room.status);
  if (lastStatus.current !== room.status) {
    if (lastStatus.current === 'ended' && room.status === 'playing') round.current++;
    lastStatus.current = room.status;
  }

  const send = async (action: unknown) => {
    const r = await act(action);
    if (!r.ok) toast(r.error);
    return r;
  };

  const result = game.result;
  const coopWin = !!result && !result.draw && result.winners.length === game.seats.length && game.seats.length > 1;
  const iWon = !!result && !result.draw && (coopWin ? seated : result.winners.includes(room.you));
  let resultText = '';
  if (result) {
    if (result.draw) resultText = 'It’s a draw!';
    else if (coopWin) resultText = seated ? 'You did it together! 🎉' : `${result.winners.map(nameOf).join(' & ')} did it together! 🎉`;
    else if (result.winners.includes(room.you)) resultText = 'You win! 🎉';
    else if (result.winners.length === 0) resultText = 'Game over'; // e.g. a lost co-op game; the summary says why
    else resultText = `${result.winners.map(nameOf).join(' & ')} ${result.winners.length > 1 ? 'win' : 'wins'}`;
  }

  // Game-end sound, once, when a result appears (never on mount / reconnect into a finished game).
  const hasResult = !!result;
  const endSound = !result ? null : !seated || result.draw ? 'draw' : iWon ? 'win' : 'lose';
  const hadResult = useRef(hasResult);
  useEffect(() => {
    if (hasResult === hadResult.current) return;
    hadResult.current = hasResult;
    if (!endSound) return;
    const t = setTimeout(() => play(endSound), 280);
    return () => clearTimeout(t);
    // Only the appearance of a result triggers this; later room updates must not cancel the sound.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasResult]);

  return (
    <div className="game-view">
      <div className="game-bar">
        <h2>
          <span className="game-bar-icon" aria-hidden>
            {meta?.icon}
          </span>
          <span className="game-bar-name">{meta?.name}</span>
        </h2>
        {!seated && (
          <Badge className="chip" variant="light" color="gray" radius="sm">
            Spectating
          </Badge>
        )}
        <div className="spacer" />
        <TurnTimer clock={(game.view as { turnClock?: TurnClockView } | null)?.turnClock} room={room} />
        {focus?.on && focus.extra}
        <HowToButton gameId={game.id} compact />
        {focus?.on && (
          <Tooltip label="Players and chat" withArrow>
            <Indicator disabled={!focus.unread} label={focus.unread} size={16} offset={4} color="var(--accent)">
              <ActionIcon
                variant="subtle"
                color="gray"
                size={36}
                className="focus-chat"
                onClick={focus.openChat}
                aria-label={focus.unread ? `Players and chat (${focus.unread} unread)` : 'Players and chat'}
              >
                <IconMessageCircle size={20} />
              </ActionIcon>
            </Indicator>
          </Tooltip>
        )}
        {focus && (
          <Tooltip label={focus.on ? 'Exit full screen' : 'Full screen'} withArrow>
            <ActionIcon variant="subtle" color="gray" size={36} onClick={focus.toggle} aria-pressed={focus.on} aria-label={focus.on ? 'Exit full screen' : 'Full screen'}>
              {focus.on ? <IconMinimize size={20} /> : <IconMaximize size={20} />}
            </ActionIcon>
          </Tooltip>
        )}
        <Tooltip label={muted ? 'Sound off' : 'Sound on'} withArrow>
          <ActionIcon variant="subtle" color="gray" size={36} onClick={() => setMuted(!muted)} aria-label={muted ? 'Unmute sounds' : 'Mute sounds'} aria-pressed={muted}>
            {muted ? <IconVolumeOff size={20} /> : <IconVolume size={20} />}
          </ActionIcon>
        </Tooltip>
        {canResign && (
          <Button
            variant="subtle"
            color="gray"
            className="game-bar-resign"
            leftSection={<IconFlag size={16} />}
            title="Resign this game"
            onClick={async () => {
              if (!(await confirmAction({ title: 'Resign this game?', message: 'Your opponent will get the win.', confirmLabel: 'Resign', danger: true }))) return;
              const r = await resign();
              if (!r.ok) toast(r.error);
            }}
          >
            <span className="game-bar-label">Resign</span>
          </Button>
        )}
        {isHost && (
          <Button
            variant="default"
            title="Back to lobby"
            leftSection={<IconArrowBackUp size={16} />}
            onClick={async () => {
              if (room.status === 'playing' && !(await confirmAction({ title: 'End this game?', message: 'Everyone goes back to the lobby.', confirmLabel: 'End game' }))) return;
              const r = await backToLobby();
              if (!r.ok) toast(r.error);
            }}
          >
            <span className="game-bar-label">Back to lobby</span>
            <span className="game-bar-short" aria-hidden>
              Lobby
            </span>
          </Button>
        )}
      </div>

      <div className={`game-stage${Component?.fullBleed ? ' full-bleed' : ''}`}>
        {Component ? (
          <Component
            key={round.current}
            view={game.view}
            room={room}
            seats={game.seats}
            me={room.you}
            send={send}
            nameOf={nameOf}
          />
        ) : (
          <p className="muted">This game isn’t available in this version.</p>
        )}
      </div>

      {result && (
        <Paper className={`result-bar ${iWon ? 'won' : ''}`} role="status" radius="lg" withBorder>
          {iWon && (
            <div className="confetti" aria-hidden>
              {CONFETTI.map((i) => (
                <i key={i} style={{ ['--i' as string]: i }} />
              ))}
            </div>
          )}
          <div className="result-text">
            <strong className="result-title">{resultText}</strong>
            {result.summary && <div className="muted small">{result.summary}</div>}
          </div>
          <div className="spacer" />
          <div className="result-actions">
            {(seated || isHost) && (
              <Button
                onClick={async () => {
                  const r = await rematch();
                  if (!r.ok) toast(r.error);
                }}
              >
                Play again
              </Button>
            )}
            {isHost && (
              <Button variant="default" onClick={() => backToLobby()}>
                Lobby
              </Button>
            )}
          </div>
        </Paper>
      )}
    </div>
  );
}
