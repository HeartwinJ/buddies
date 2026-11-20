import { useEffect, useRef, useState } from 'react';
import type { RoomView } from '../../../shared/protocol.ts';
import { LIMITS } from '../../../shared/protocol.ts';
import { kick, renameSelf, sendChat, useNet } from '../net.ts';
import { toast } from '../ui.ts';

export function Sidebar({ room, onClose }: { room: RoomView; onClose: () => void }) {
  return (
    <aside className="sidebar" aria-label="Players and chat">
      <div className="sidebar-head">
        <h3>Players · {room.players.length}</h3>
        <button className="btn btn-ghost btn-icon drawer-close" onClick={onClose} aria-label="Close">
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
          {p.id === room.you ? (
            <MyName name={p.name} isHost={p.id === room.hostId} />
          ) : (
            <span className="pname">
              {p.name}
              {p.id === room.hostId && <span title="Host"> 👑</span>}
              {!p.connected && <span className="muted small"> · away</span>}
            </span>
          )}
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

/** Your own row: click the name to rename yourself inline. */
function MyName({ name, isHost }: { name: string; isHost: boolean }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const busy = useRef(false);
  const editingRef = useRef(false);
  editingRef.current = editing;

  const save = async () => {
    if (busy.current || !editingRef.current) return;
    const next = draft.replace(/\s+/g, ' ').trim();
    if (!next || next === name) return setEditing(false);
    busy.current = true;
    const r = await renameSelf(next);
    busy.current = false;
    if (!r.ok) return toast(r.error);
    setEditing(false);
  };

  if (editing) {
    return (
      <form
        className="rename-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input
          autoFocus
          value={draft}
          maxLength={LIMITS.nameLength}
          aria-label="Your nickname"
          autoComplete="nickname"
          onFocus={(e) => e.target.select()}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              editingRef.current = false;
              setEditing(false);
            }
          }}
        />
      </form>
    );
  }
  return (
    <button
      className="pname pname-me"
      title="Change your nickname"
      onClick={() => {
        setDraft(name);
        setEditing(true);
      }}
    >
      <span className="pname-text">{name}</span>
      <span className="muted"> (you)</span>
      {isHost && <span title="Host"> 👑</span>}
      <span className="pname-edit" aria-hidden>
        ✎
      </span>
    </button>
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
        <input
          value={text}
          maxLength={LIMITS.chatLength}
          placeholder="Say something…"
          aria-label="Chat message"
          enterKeyHint="send"
          onChange={(e) => setText(e.target.value)}
        />
      </form>
    </div>
  );
}
