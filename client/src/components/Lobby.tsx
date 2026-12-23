import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Button, CloseButton, NativeSelect, Paper, Switch, TextInput, Tooltip, UnstyledButton, VisuallyHidden } from '@mantine/core';
import { IconPlayerPlayFilled, IconSearch, IconStar, IconStarFilled, IconUsers } from '@tabler/icons-react';
import type { RoomView } from '../../../shared/protocol.ts';
import { GAME_BY_ID, GAME_GROUPS, GAME_METAS, defaultOptions } from '../../../shared/games/registry.ts';
import { optionShown, validOptionValue, type GameMeta, type TextOption } from '../../../shared/games/types.ts';
import { canManage } from '../../../shared/roles.ts';
import { selectGame, startGame } from '../net.ts';
import { GAME_COMPONENTS } from '../games/index.ts';
import { setFits, togglePinned, useMyGames } from '../myGames.ts';
import { playerCountLabel, toast } from '../ui.ts';
import { useCallFact, useCameras } from '../call/store.ts';
import { CallGrid } from './call/people.tsx';
import { HowToButton } from './HowToPlay.tsx';

const MY_GAMES_MAX = 8;
/** In a room with more people than any game seats, the biggest games count as fitting; the others watch. */
const MOST_PLAYERS = Math.max(...GAME_METAS.map((g) => g.maxPlayers));

/** The card shows the description's first sentence; the full text is its tooltip. */
const firstSentence = (d: string) => d.split(/(?<=[.!?])\s/)[0];

/** Short player range for a card, e.g. "2–12" or "2". */
const range = (g: GameMeta) => (g.minPlayers === g.maxPlayers ? `${g.minPlayers}` : `${g.minPlayers}–${g.maxPlayers}`);

/** `view` (while in a call): switch between the games and everyone in the call. */
export function Lobby({ room, view }: { room: RoomView; view?: { grid: boolean; show: (grid: boolean) => void } }) {
  const isHost = canManage(room, room.you);
  const [starting, setStarting] = useState(false);
  const [query, setQuery] = useState('');
  const [section, setSection] = useState<string | null>(null);
  const footer = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { recent, pinned, fits } = useMyGames();
  const grid = !!view?.grid;
  const inCall = useCallFact((s) => s.view.members.length);
  const cameras = useCameras().size;
  const online = room.players.filter((p) => p.connected).length;
  const selected = room.selectedGame ? GAME_BY_ID[room.selectedGame]?.meta : null;
  const host = room.players.find((p) => p.id === room.hostId);

  const q = query.trim().toLowerCase();
  const group = Math.min(online, MOST_PLAYERS);
  const fitsGroup = (g: GameMeta) => group >= g.minPlayers && group <= g.maxPlayers;
  const matches = (g: GameMeta) => !q || g.name.toLowerCase().includes(q) || g.description.toLowerCase().includes(q);
  // The "fits" switch hides games made for a different group size (they stay one tap away below the list).
  const shown = (g: GameMeta) => matches(g) && (!fits || fitsGroup(g));
  const groups = GAME_GROUPS.map((gr) => ({ id: gr.id, label: gr.label, games: gr.games.map((m) => m.meta).filter(shown) })).filter((gr) => gr.games.length);
  const hiddenCount = fits ? GAME_METAS.filter((g) => matches(g) && !fitsGroup(g)).length : 0;
  const mine = [...pinned, ...recent.filter((id) => !pinned.includes(id))]
    .filter((id) => GAME_BY_ID[id])
    .slice(0, MY_GAMES_MAX)
    .map((id) => GAME_BY_ID[id].meta);

  const pick = async (id: string) => {
    if (!isHost) return;
    const meta = GAME_BY_ID[id].meta;
    const r = await selectGame(id, room.selectedGame === id ? room.options : defaultOptions(meta));
    if (!r.ok) toast(r.error);
  };

  const setOptions = async (patch: Record<string, string | number>) => {
    if (!room.selectedGame) return;
    const r = await selectGame(room.selectedGame, { ...room.options, ...patch });
    if (!r.ok) toast(r.error);
  };
  const setOption = (key: string, value: string | number) => setOptions({ [key]: value });
  const Extras = room.selectedGame ? GAME_COMPONENTS[room.selectedGame]?.LobbyExtras : undefined;
  // Current values (defaults filled in) decide which conditional (showIf) options are shown.
  const values = selected ? { ...defaultOptions(selected), ...room.options } : room.options;
  const shownOptions = selected?.options?.filter((o) => optionShown(o, values)) ?? [];

  // When the footer is not sticky (short screens) bring it into view after a game is picked.
  useEffect(() => {
    if (room.selectedGame) footer.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [room.selectedGame]);

  // Highlight the jump-bar chip of the section at the top of the list.
  const groupKey = groups.map((g) => g.id).join(',');
  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof IntersectionObserver === 'undefined') return;
    const root = list.closest('.room-main');
    const seen = new Map<string, boolean>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting);
        const first = [...list.querySelectorAll<HTMLElement>('.lobby-section')].find((el) => seen.get(el.id));
        setSection(first ? first.id : null);
      },
      { root, rootMargin: '-140px 0px -55% 0px' },
    );
    list.querySelectorAll('.lobby-section').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [groupKey]);

  // Scroll only the room's game area (scrollIntoView would also shift the page and hide the top bar).
  const jump = (id: string) => {
    const el = document.getElementById(`lobby-${id}`);
    const root = el?.closest<HTMLElement>('.room-main');
    const tools = document.querySelector<HTMLElement>('.lobby-tools');
    if (!el || !root) return el?.scrollIntoView({ block: 'start' });
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const top = el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - (tools?.offsetHeight ?? 0) - 8;
    root.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' });
  };

  const start = async () => {
    setStarting(true);
    const r = await startGame();
    setStarting(false);
    if (!r.ok) toast(r.error);
  };

  const card = (g: GameMeta) => {
    const ok = fitsGroup(g);
    const active = room.selectedGame === g.id;
    return (
      <UnstyledButton
        key={g.id}
        className={`game-card ${active ? 'active' : ''} ${ok ? '' : 'misfit'}`}
        onClick={() => pick(g.id)}
        disabled={!isHost}
        aria-pressed={active}
        title={g.description}
      >
        <span className="game-icon" aria-hidden>
          {g.icon}
        </span>
        <span className="game-name">
          {g.name}
          {pinned.includes(g.id) && <IconStarFilled className="game-pin" size={13} aria-label="pinned" />}
        </span>
        <span className="game-players">
          <IconUsers size={14} aria-hidden />
          {ok ? range(g) : online < g.minPlayers ? `Needs ${g.minPlayers}` : `Max ${g.maxPlayers}`}
          {ok && <VisuallyHidden>players</VisuallyHidden>}
        </span>
        <span className="game-desc">{firstSentence(g.description)}</span>
      </UnstyledButton>
    );
  };

  return (
    <div className={`lobby ${grid ? 'with-grid' : ''}`}>
      <div className="lobby-head">
        <h2>{grid ? 'In the call' : 'Pick a game'}</h2>
        <p className="muted">
          {grid ? (
            <>
              {`${inCall} ${inCall === 1 ? 'person' : 'people'}`}
              <span className="lobby-cameras">{`, ${cameras} ${cameras === 1 ? 'camera' : 'cameras'} on`}</span>
            </>
          ) : isHost ? (
            <>
              You’re {room.you === room.hostId ? 'the host' : 'a co-host'}
              <span className="lobby-hint"> — choose a game and hit start.</span>
            </>
          ) : (
            `Waiting for ${host?.name ?? 'the host'} to pick a game…`
          )}
        </p>
        {view && (
          <div className="lobby-view" role="group" aria-label="Show">
            {[false, true].map((g) => (
              <button key={String(g)} type="button" aria-pressed={view.grid === g} onClick={() => view.show(g)}>
                {g ? 'Large grid' : 'Games'}
              </button>
            ))}
          </div>
        )}
      </div>

      {grid ? (
        <CallGrid room={room} />
      ) : (
        <>
          <div className="lobby-tools">
            <div className="lobby-filters">
              <TextInput
                className="lobby-search"
                value={query}
                onChange={(e) => setQuery(e.currentTarget.value)}
                onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
                placeholder={`Search ${GAME_METAS.length} games`}
                aria-label="Search games"
                leftSection={<IconSearch size={16} aria-hidden />}
                rightSection={query ? <CloseButton size="sm" aria-label="Clear" onClick={() => setQuery('')} /> : null}
                autoComplete="off"
                spellCheck={false}
              />
              <Switch
                className="lobby-fits"
                checked={fits}
                onChange={(e) => setFits(e.currentTarget.checked)}
                label={`Fits ${group} ${group === 1 ? 'player' : 'players'}`}
              />
            </div>
            {groups.length > 1 && (
              <nav className="lobby-jump" aria-label="Jump to a kind of game">
                {groups.map((gr) => (
                  <button
                    key={gr.id}
                    type="button"
                    className={`lobby-jump-chip ${section === `lobby-${gr.id}` ? 'on' : ''}`}
                    aria-current={section === `lobby-${gr.id}` ? 'true' : undefined}
                    onClick={() => jump(gr.id)}
                  >
                    {gr.label}
                    <span>{gr.games.length}</span>
                  </button>
                ))}
              </nav>
            )}
          </div>

          <div className="lobby-list" ref={listRef}>
            {!q && mine.length > 0 && (
              <section className="lobby-mine" aria-labelledby="lobby-mine-title">
                <h3 id="lobby-mine-title" className="lobby-sec-title">
                  Your games
                </h3>
                <div className="game-chips">
                  {mine.map((g) => (
                    <UnstyledButton
                      key={g.id}
                      className={`game-chip ${room.selectedGame === g.id ? 'active' : ''}`}
                      onClick={() => pick(g.id)}
                      disabled={!isHost}
                      aria-pressed={room.selectedGame === g.id}
                    >
                      <span aria-hidden>{g.icon}</span>
                      {g.name}
                      {pinned.includes(g.id) && <IconStarFilled className="game-pin" size={12} aria-label="pinned" />}
                    </UnstyledButton>
                  ))}
                </div>
              </section>
            )}

            {groups.map((gr) => (
              <section key={gr.id} id={`lobby-${gr.id}`} className="lobby-section" aria-labelledby={`lobby-${gr.id}-title`}>
                <h3 id={`lobby-${gr.id}-title`} className="lobby-sec-title">
                  {gr.label}
                  <span>{gr.games.length}</span>
                </h3>
                <div className="game-grid">{gr.games.map(card)}</div>
              </section>
            ))}

            {q && groups.length === 0 && hiddenCount === 0 && (
              <div className="lobby-empty">
                <p>No games match “{query.trim()}”.</p>
                <Button variant="default" onClick={() => setQuery('')}>
                  Clear search
                </Button>
              </div>
            )}

            {hiddenCount > 0 && (
              <div className="lobby-hidden">
                <p>
                  {hiddenCount} more {hiddenCount === 1 ? 'game' : 'games'}
                  {q ? ` matching “${query.trim()}”` : ''} {hiddenCount === 1 ? 'needs' : 'need'} a different number of players.
                </p>
                <Button variant="default" onClick={() => setFits(false)}>
                  Show all games
                </Button>
              </div>
            )}
          </div>
        </>
      )}

      {selected && (
        <Paper className="lobby-footer" ref={footer} radius="lg" withBorder shadow="md">
          <div className="lobby-selected">
            <span className="game-icon" aria-hidden>
              {selected.icon}
            </span>
            <div className="lobby-selected-text">
              <strong>{selected.name}</strong>
              {online > selected.maxPlayers ? (
                <div className="muted small">Only {selected.maxPlayers} can play — others will watch.</div>
              ) : (
                <div className="muted small">{playerCountLabel(selected)}</div>
              )}
            </div>
            <Tooltip label={pinned.includes(selected.id) ? 'Unpin from your games' : 'Pin to your games'} withArrow>
              <ActionIcon
                className="lobby-pin"
                variant="subtle"
                size="lg"
                aria-label={pinned.includes(selected.id) ? `Unpin ${selected.name}` : `Pin ${selected.name}`}
                aria-pressed={pinned.includes(selected.id)}
                onClick={() => togglePinned(selected.id)}
              >
                {pinned.includes(selected.id) ? <IconStarFilled size={18} /> : <IconStar size={18} />}
              </ActionIcon>
            </Tooltip>
            <HowToButton gameId={selected.id} />
          </div>
          {(Extras || shownOptions.length > 0) && (
            <div className="lobby-options">
              {Extras && <Extras room={room} isHost={isHost} setOptions={setOptions} />}
              {shownOptions.map((o) =>
                o.type === 'text' ? (
                  <TextOptionField key={o.key} option={o} value={String(values[o.key] ?? '')} disabled={!isHost} onCommit={(v) => setOption(o.key, v)} />
                ) : (
                  <label key={o.key} className="field inline">
                    <span>{o.label}</span>
                    <NativeSelect
                      size="sm"
                      value={String(room.options[o.key] ?? o.default)}
                      disabled={!isHost}
                      onChange={(e) => {
                        const choice = o.choices.find((c) => String(c.value) === e.currentTarget.value);
                        if (choice) setOption(o.key, choice.value);
                      }}
                      data={o.choices.map((c) => ({ value: String(c.value), label: c.label }))}
                    />
                  </label>
                ),
              )}
            </div>
          )}
          <div className="lobby-action">
            {isHost ? (
              <Button
                className="btn-primary"
                size="md"
                onClick={start}
                loading={starting}
                disabled={online < selected.minPlayers}
                leftSection={online < selected.minPlayers ? undefined : <IconPlayerPlayFilled size={16} />}
              >
                {online < selected.minPlayers ? `Need ${selected.minPlayers} players` : 'Start'}
              </Button>
            ) : (
              <span className="muted">Waiting for host to start…</span>
            )}
          </div>
        </Paper>
      )}
    </div>
  );
}

/** A free-text lobby option. Edits stay local until Enter or leaving the field, then go to the server. */
function TextOptionField({
  option,
  value,
  disabled,
  onCommit,
}: {
  option: TextOption;
  value: string;
  disabled: boolean;
  onCommit: (v: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const [editing, setEditing] = useState(false);
  // Follow the room's value unless the host is mid-edit.
  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);
  const commit = () => {
    setEditing(false);
    const v = draft.trim();
    if (v === value) return setDraft(value);
    if (validOptionValue(option, v) === undefined) {
      toast(`That ${option.label.toLowerCase()} isn’t valid`);
      return setDraft(value);
    }
    onCommit(v);
  };
  return (
    <label className="field inline">
      <span>{option.label}</span>
      <TextInput
        size="sm"
        value={draft}
        disabled={disabled}
        maxLength={option.maxLength}
        placeholder={option.placeholder}
        w={`${Math.min(option.maxLength, 12) + 4}ch`}
        autoComplete="off"
        spellCheck={false}
        onFocus={() => setEditing(true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    </label>
  );
}
