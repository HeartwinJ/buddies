import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Badge, Tabs, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import { IconCrown, IconInfoCircle, IconMessage, IconPencil, IconSend2, IconUserMinus, IconUsers, IconX } from '@tabler/icons-react';
import type { ChatMessage, RoomView } from '../../../shared/protocol.ts';
import { LIMITS } from '../../../shared/protocol.ts';
import { kick, renameSelf, sendChat, useNet } from '../net.ts';
import { toast } from '../ui.ts';
import { PlayerAvatar } from './PlayerAvatar.tsx';
import { confirmAction } from './Confirm.tsx';

export function Sidebar({ room, onClose }: { room: RoomView; onClose: () => void }) {
  const [tab, setTab] = useState<string | null>('chat');
  const { chat } = useNet();
  // Unread dot on the Chat tab while People is open.
  const lastId = chat.length ? chat[chat.length - 1].id : 0;
  const [seen, setSeen] = useState(lastId);
  useEffect(() => {
    if (tab === 'chat' || lastId < seen) setSeen(lastId);
  }, [tab, lastId, seen]);
  const unread = tab === 'chat' ? 0 : chat.filter((m) => m.id > seen && m.from && m.from !== room.you).length;
  const online = room.players.filter((p) => p.connected).length;

  return (
    <aside className="sidebar" aria-label="Players and chat">
      <Tabs value={tab} onChange={setTab} className="side-tabs" keepMounted={false}>
        <div className="side-tabs-head">
          <Tabs.List grow className="side-tabs-list">
            <Tabs.Tab value="chat" leftSection={<IconMessage size={16} />} rightSection={unread ? <Badge size="xs" circle>{unread}</Badge> : null}>
              Chat
            </Tabs.Tab>
            <Tabs.Tab value="people" leftSection={<IconUsers size={16} />} rightSection={<span className="tab-count">{online}</span>}>
              People
            </Tabs.Tab>
          </Tabs.List>
          <ActionIcon variant="subtle" color="gray" size={36} className="drawer-close" onClick={onClose} aria-label="Close">
            <IconX size={18} />
          </ActionIcon>
        </div>
        <Tabs.Panel value="chat" className="side-panel">
          <Chat />
        </Tabs.Panel>
        <Tabs.Panel value="people" className="side-panel">
          <Players room={room} />
        </Tabs.Panel>
      </Tabs>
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
          <PlayerAvatar name={p.name} color={p.color} size={32} online={p.connected} />
          {p.id === room.you ? (
            <MyName name={p.name} isHost={p.id === room.hostId} />
          ) : (
            <span className="pname">
              <span className="pname-text">{p.name}</span>
              {p.id === room.hostId && <HostMark />}
              {!p.connected && <span className="pname-sub">away</span>}
            </span>
          )}
          {showScores && <span className="score">{gameScores[p.id] ?? 0}</span>}
          {isHost && p.id !== room.you && (
            <Tooltip label={`Remove ${p.name}`} withArrow>
              <ActionIcon
                variant="subtle"
                color="gray"
                size={32}
                className="kick"
                aria-label={`Remove ${p.name}`}
                onClick={async () => {
                  const ok = await confirmAction({ title: `Remove ${p.name}?`, message: 'They’ll be taken out of the room. They can rejoin with the link.', confirmLabel: 'Remove', danger: true });
                  if (!ok) return;
                  const r = await kick(p.id);
                  if (!r.ok) toast(r.error);
                }}
              >
                <IconUserMinus size={16} />
              </ActionIcon>
            </Tooltip>
          )}
        </li>
      ))}
    </ul>
  );
}

function HostMark() {
  return (
    <Tooltip label="Host" withArrow>
      <span className="host-mark" aria-label="Host">
        <IconCrown size={14} />
      </span>
    </Tooltip>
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
        <TextInput
          autoFocus
          size="sm"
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
    <UnstyledButton
      className="pname pname-me"
      title="Change your nickname"
      onClick={() => {
        setDraft(name);
        setEditing(true);
      }}
    >
      <span className="pname-text">{name}</span>
      <span className="pname-you">you</span>
      {isHost && <HostMark />}
      <span className="pname-edit" aria-hidden>
        <IconPencil size={14} />
      </span>
    </UnstyledButton>
  );
}

const GROUP_MS = 5 * 60_000;
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const ONLY_EMOJI = /^(\p{Extended_Pictographic}|\p{Emoji_Component}|\u200d|\ufe0f|\s)+$/u;
const isEmojiOnly = (t: string) => t.length <= 12 && ONLY_EMOJI.test(t) && /\p{Extended_Pictographic}/u.test(t);

function Chat() {
  const { chat, room } = useNet();
  const [text, setText] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const playerOf = (id: string | null) => room?.players.find((p) => p.id === id);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.length]);

  const send = () => {
    if (!text.trim()) return;
    sendChat(text);
    setText('');
  };

  return (
    <div className="chat">
      <div className="chat-list" ref={listRef}>
        {chat.length === 0 && <div className="chat-empty">No messages yet. Say hi!</div>}
        {chat.map((m, i) => {
          if (!m.from) return <SystemMsg key={m.id} m={m} />;
          const prev = chat[i - 1];
          const cont = !!prev && prev.from === m.from && m.at - prev.at < GROUP_MS;
          const p = playerOf(m.from);
          return (
            <div key={m.id} className={`msg ${cont ? 'cont' : ''}`}>
              {cont ? (
                <span className="msg-spacer" />
              ) : (
                <PlayerAvatar name={m.name} color={p?.color ?? 'var(--surface-3)'} size={28} />
              )}
              <div className="msg-body">
                {!cont && (
                  <div className="msg-meta">
                    <span className="msg-who">{m.name}</span>
                    <span className="msg-when">{timeFmt.format(m.at)}</span>
                  </div>
                )}
                <div className={`msg-text ${isEmojiOnly(m.text) ? 'emoji' : ''}`}>{m.text}</div>
              </div>
            </div>
          );
        })}
      </div>
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <TextInput
          value={text}
          maxLength={LIMITS.chatLength}
          placeholder="Message"
          aria-label="Chat message"
          enterKeyHint="send"
          size="md"
          radius="md"
          onChange={(e) => setText(e.currentTarget.value)}
          rightSection={
            <ActionIcon type="submit" variant="subtle" color="gray" aria-label="Send" disabled={!text.trim()}>
              <IconSend2 size={18} />
            </ActionIcon>
          }
        />
      </form>
    </div>
  );
}

function SystemMsg({ m }: { m: ChatMessage }) {
  return (
    <div className="msg system">
      <span className="sys-icon" aria-hidden>
        <IconInfoCircle size={14} />
      </span>
      <span className="sys-body">{m.text}</span>
    </div>
  );
}
