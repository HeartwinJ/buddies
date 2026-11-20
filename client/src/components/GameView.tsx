import { useEffect, useRef } from 'react';
import type { Ack, RoomView } from '../../../shared/protocol.ts';
import { GAME_BY_ID } from '../../../shared/games/registry.ts';
import { GAME_COMPONENTS } from '../games/index.ts';
import { act, backToLobby, rematch, socket } from '../net.ts';
import { play, useMuted } from '../sound.ts';
import { toast } from '../ui.ts';
import './game-view.css';

function resign(): Promise<Ack> {
  return new Promise((resolve) =>
    socket.timeout(8000).emit('room:resign', (err: unknown, r: Ack) =>
      resolve(err ? { ok: false, error: 'Server did not respond' } : r),
    ),
  );
}

const CONFETTI = Array.from({ length: 18 }, (_, i) => i);

export function GameView({ room }: { room: RoomView }) {
  const game = room.game!;
  const meta = GAME_BY_ID[game.id]?.meta;
  const Component = GAME_COMPONENTS[game.id];
  const isHost = room.you === room.hostId;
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
    else if (coopWin) resultText = 'You did it together! 🎉';
    else if (result.winners.includes(room.you)) resultText = 'You win! 🎉';
    else resultText = `${result.winners.map(nameOf).join(' & ')} wins`;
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
          <span aria-hidden>{meta?.icon}</span> <span className="game-bar-name">{meta?.name}</span>
        </h2>
        {!seated && <span className="chip">Spectating</span>}
        <div className="spacer" />
        <button
          className="btn btn-ghost btn-icon"
          onClick={() => setMuted(!muted)}
          title={muted ? 'Sound off — click to unmute' : 'Sound on — click to mute'}
          aria-label={muted ? 'Unmute sounds' : 'Mute sounds'}
          aria-pressed={muted}
        >
          {muted ? '🔇' : '🔊'}
        </button>
        {canResign && (
          <button
            className="btn btn-ghost game-bar-resign"
            title="Resign this game"
            onClick={async () => {
              if (!confirm('Resign this game? Your opponent will get the win.')) return;
              const r = await resign();
              if (!r.ok) toast(r.error);
            }}
          >
            <span aria-hidden>🏳️</span>
            <span className="game-bar-label">Resign</span>
          </button>
        )}
        {isHost && (
          <button
            className="btn btn-ghost"
            title="Back to lobby"
            onClick={async () => {
              if (room.status === 'playing' && !confirm('End this game and go back to the lobby?')) return;
              const r = await backToLobby();
              if (!r.ok) toast(r.error);
            }}
          >
            <span className="game-bar-label">Back to lobby</span>
            <span className="game-bar-short" aria-hidden>
              Lobby
            </span>
          </button>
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
        <div className={`result-bar card ${iWon ? 'won' : ''}`} role="status">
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
              <button
                className="btn btn-primary"
                onClick={async () => {
                  const r = await rematch();
                  if (!r.ok) toast(r.error);
                }}
              >
                Play again
              </button>
            )}
            {isHost && (
              <button className="btn" onClick={() => backToLobby()}>
                Lobby
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
