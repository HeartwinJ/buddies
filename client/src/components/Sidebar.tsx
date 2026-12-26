import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Badge, Tabs, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import { IconCrown, IconHeadphones, IconInfoCircle, IconMessage, IconMessageOff, IconMicrophone, IconMicrophoneOff, IconPencil, IconSend2, IconShieldFilled, IconUserPlus, IconUsers, IconVideo, IconX } from '@tabler/icons-react';
import type { ChatMessage, RoomView } from '../../../shared/protocol.ts';
import { LIMITS } from '../../../shared/protocol.ts';
import { canModerate, chatRefusal, isCoHost } from '../../../shared/roles.ts';
import { useCallFact, useCameras, useVoice } from '../call/store.ts';
import { offerAccount, renameSelf, sendChat, useNet } from '../net.ts';
import { toast } from '../ui.ts';
import { AccountMenu } from './account/AccountMenu.tsx';
import { CallSection } from './call/people.tsx';
import { PlayerAvatar } from './PlayerAvatar.tsx';
import { PersonMenu } from './PersonMenu.tsx';

/** `call`: with the call on top, except on phones, where it has its own bar. `tiles`: and its cameras. */
export function Sidebar({ room, onClose, call = true, callInGrid = false, tiles = false }: { room: RoomView; onClose: () => void; call?: boolean; callInGrid?: boolean; tiles?: boolean }) {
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
      {call && <CallSection room={room} inGrid={callInGrid} tiles={tiles} />}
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
          <AccountMenu inRoom />
        </Tabs.Panel>
      </Tabs>
    </aside>
  );
}

function Players({ room }: { room: RoomView }) {
  const gameScores = room.game ? room.scores[room.game.id] ?? {} : {};
  const hasCalls = useCallFact((s) => s.available);
  const cameras = useCameras();
  const showScores = room.game && Object.keys(gameScores).length > 0;
  return (
    <ul className="players">
      {room.players.map((p) => (
        <li key={p.id} className={p.connected ? '' : 'offline'}>
          <PlayerAvatar name={p.name} color={p.color} size={32} online={p.connected} voice={p.id} />
          {p.id === room.you ? (
            <MyName name={p.name} marks={<Marks room={room} id={p.id} />} />
          ) : (
            <span className="pname">
              <span className="pname-text">{p.name}</span>
              <Marks room={room} id={p.id} />
              {!p.connected && <span className="pname-sub">away</span>}
            </span>
          )}
          {cameras.size > 0 && (
            <span className="call-voice cam" {...(cameras.has(p.id) && { role: 'img', 'aria-label': 'Camera on', title: 'Camera on' })}>
              {cameras.has(p.id) && <IconVideo size={16} />}
            </span>
          )}
          {hasCalls && <VoiceIcon id={p.id} />}
          {showScores && <span className="score">{gameScores[p.id] ?? 0}</span>}
          {room.guests && (room.guests.includes(p.id) ? <OfferAccount id={p.id} name={p.name} /> : <span className="person-menu-gap" />)}
          {/* Rows without a menu keep its space, so the scores line up. */}
          {room.manage && (canModerate(room, room.you, p.id) ? <PersonMenu room={room} person={p} /> : <span className="person-menu-gap" />)}
        </li>
      ))}
    </ul>
  );
}

/** For the owner of this server: ask a guest to make an account. */
function OfferAccount({ id, name }: { id: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const offer = async () => {
    setBusy(true);
    const r = await offerAccount(id);
    setBusy(false);
    toast(r.ok ? `Asked ${name} to create an account` : r.error, r.ok ? 'info' : 'error');
  };
  return (
    <Tooltip label="Invite to create an account" withArrow>
      <ActionIcon variant="subtle" color="gray" size={32} loading={busy} onClick={() => void offer()} aria-label={`Invite ${name} to create an account`}>
        <IconUserPlus size={18} />
      </ActionIcon>
    </Tooltip>
  );
}

/** How someone is doing in the call. Keeps its space when they aren't in it. */
function VoiceIcon({ id }: { id: string }) {
  const voice = useVoice(id);
  if (!voice) return <span className="call-voice" />;
  const [label, Icon] = voice === 'listening' ? (['Listening', IconHeadphones] as const) : voice === 'muted' ? (['Muted in the call', IconMicrophoneOff] as const) : (['In the call', IconMicrophone] as const);
  return (
    <span className={`call-voice ${voice}`} role="img" aria-label={label} title={label}>
      <Icon size={16} />
    </span>
  );
}

/** Role and mute marks next to a name. (Only hosts are told who is muted, besides the muted person.) */
function Marks({ room, id }: { room: RoomView; id: string }) {
  const mark = (label: string, cls: string, icon: ReactNode) => (
    <Tooltip label={label} withArrow>
      <span className={`mark ${cls}`} role="img" aria-label={label}>
        {icon}
      </span>
    </Tooltip>
  );
  return (
    <>
      {id === room.hostId && mark('Host', 'mark-host', <IconCrown size={14} />)}
      {isCoHost(room, id) && mark('Co-host', 'mark-cohost', <IconShieldFilled size={14} />)}
      {(id === room.you ? room.chatMuted : room.manage?.muted.includes(id)) && mark('Chat muted', 'mark-muted', <IconMessageOff size={14} />)}
    </>
  );
}

/** Your own row: click the name to rename yourself inline. */
function MyName({ name, marks }: { name: string; marks: ReactNode }) {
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
      {marks}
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

const REFUSED = { muted: 'A host muted your chat', hosts: 'Only hosts can chat right now' };

function Chat() {
  const { chat, room } = useNet();
  const [text, setText] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const playerOf = (id: string | null) => room?.players.find((p) => p.id === id);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat.length]);

  const refused = room && chatRefusal(room, room.you, room.chatMuted);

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
          // A half-written message is kept for later, but makes way for the reason.
          value={refused ? '' : text}
          disabled={!!refused}
          maxLength={LIMITS.chatLength}
          placeholder={refused ? REFUSED[refused] : 'Message'}
          aria-label="Chat message"
          enterKeyHint="send"
          size="md"
          radius="md"
          onChange={(e) => setText(e.currentTarget.value)}
          rightSection={
            <ActionIcon type="submit" variant="subtle" color="gray" aria-label="Send" disabled={!!refused || !text.trim()}>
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
