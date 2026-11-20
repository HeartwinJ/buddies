import type { RoomView } from '../../../shared/protocol.ts';
import { GAME_BY_ID } from '../../../shared/games/registry.ts';
import { GAME_COMPONENTS } from '../games/index.ts';
import { act, backToLobby, rematch } from '../net.ts';
import { toast } from '../ui.ts';

export function GameView({ room }: { room: RoomView }) {
  const game = room.game!;
  const meta = GAME_BY_ID[game.id]?.meta;
  const Component = GAME_COMPONENTS[game.id];
  const isHost = room.you === room.hostId;
  const seated = game.seats.includes(room.you);
  const nameOf = (id: string) => room.players.find((p) => p.id === id)?.name ?? '?';

  const send = async (action: unknown) => {
    const r = await act(action);
    if (!r.ok) toast(r.error);
    return r;
  };

  const result = game.result;
  let resultText = '';
  if (result) {
    if (result.draw) resultText = 'It’s a draw!';
    else if (result.winners.length === game.seats.length && game.seats.length > 1) resultText = 'You did it together! 🎉';
    else if (result.winners.includes(room.you)) resultText = 'You win! 🎉';
    else resultText = `${result.winners.map(nameOf).join(' & ')} wins`;
  }

  return (
    <div className="game-view">
      <div className="game-bar">
        <h2>
          {meta?.icon} {meta?.name}
        </h2>
        {!seated && <span className="chip">Spectating</span>}
        <div className="spacer" />
        {isHost && (
          <button
            className="btn btn-ghost"
            onClick={async () => {
              if (room.status === 'playing' && !confirm('End this game and go back to the lobby?')) return;
              const r = await backToLobby();
              if (!r.ok) toast(r.error);
            }}
          >
            Back to lobby
          </button>
        )}
      </div>

      <div className={`game-stage${Component?.fullBleed ? ' full-bleed' : ''}`}>
        {Component ? (
          <Component view={game.view} room={room} seats={game.seats} me={room.you} send={send} nameOf={nameOf} />
        ) : (
          <p className="muted">This game isn’t available in this version.</p>
        )}
      </div>

      {result && (
        <div className="result-bar card" role="status">
          <div>
            <strong className="result-title">{resultText}</strong>
            {result.summary && <div className="muted small">{result.summary}</div>}
          </div>
          <div className="spacer" />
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
      )}
    </div>
  );
}
