import { useEffect, useRef, useState } from 'react';
import type { RoomView } from '../../../shared/protocol.ts';
import { LIMITS } from '../../../shared/protocol.ts';
import { kick, sendChat, useNet } from '../net.ts';
import { toast } from '../ui.ts';

export function Sidebar({ room, onClose }: { room: RoomView; onClose: () => void }) {
  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <h3>Players</h3>
        <button className="btn btn-ghost drawer-close" onClick={onClose} aria-label="Close">
          ✕
        </button>
      </div>
      <Players room={room} />
      <Chat />
    </aside>
  );
}

function Players({ room }: { room: RoomView }) {
  const isHost = room.you === room.hostId;
  const gameScores = room.game ? room.scores[room.game.id] ?? {} : {};
  const showScores = room.game && Object.keys(gameScores).length > 0;
  return (
    <ul className="players">
      {room.players.map((p) => (
        <li key={p.id} className={p.connected ? '' : 'offline'}>
          <span className="avatar" style={{ background: p.color }}>
            {p.name.slice(0, 1).toUpperCase()}
          </span>
          <span className="pname">
            {p.name}
            {p.id === room.you && <span className="muted"> (you)</span>}
            {p.id === room.hostId && <span title="Host"> 👑</span>}
            {!p.connected && <span className="muted small"> · away</span>}
          </span>
          {showScores && <span className="score">{gameScores[p.id] ?? 0}</span>}
          {isHost && p.id !== room.you && (
            <button
              className="btn btn-ghost btn-xs kick"
              title={`Remove ${p.name}`}
              onClick={async () => {
                if (!confirm(`Remove ${p.name} from the room?`)) return;
                const r = await kick(p.id);
                if (!r.ok) toast(r.error);
              }}
            >
              ✕
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function Chat() {
  const { chat, room } = useNet();
  const [text, setText] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const colorOf = (id: string | null) => room?.players.find((p) => p.id === id)?.color;

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.length]);

  return (
    <div className="chat">
      <div className="chat-list" ref={listRef}>
        {chat.map((m) =>
          m.from ? (
            <div key={m.id} className="msg">
              <strong style={{ color: colorOf(m.from) }}>{m.name}</strong> {m.text}
            </div>
          ) : (
            <div key={m.id} className="msg system">
              {m.text}
            </div>
          ),
        )}
      </div>
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          sendChat(text);
          setText('');
        }}
      >
        <input value={text} maxLength={LIMITS.chatLength} placeholder="Say something…" onChange={(e) => setText(e.target.value)} />
      </form>
    </div>
  );
}
