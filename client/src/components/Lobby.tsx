import { useEffect, useRef, useState } from 'react';
import { Button, NativeSelect, Paper, TextInput, UnstyledButton } from '@mantine/core';
import { IconPlayerPlayFilled } from '@tabler/icons-react';
import type { RoomView } from '../../../shared/protocol.ts';
import { GAME_BY_ID, GAME_METAS, defaultOptions } from '../../../shared/games/registry.ts';
import { optionShown, validOptionValue, type TextOption } from '../../../shared/games/types.ts';
import { selectGame, startGame } from '../net.ts';
import { GAME_COMPONENTS } from '../games/index.ts';
import { playerCountLabel, toast } from '../ui.ts';
import { HowToButton } from './HowToPlay.tsx';

export function Lobby({ room }: { room: RoomView }) {
  const isHost = room.you === room.hostId;
  const [starting, setStarting] = useState(false);
  const footer = useRef<HTMLDivElement>(null);
  const online = room.players.filter((p) => p.connected).length;
  const selected = room.selectedGame ? GAME_BY_ID[room.selectedGame]?.meta : null;
  const host = room.players.find((p) => p.id === room.hostId);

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

  const start = async () => {
    setStarting(true);
    const r = await startGame();
    setStarting(false);
    if (!r.ok) toast(r.error);
  };

  return (
    <div className="lobby">
      <div className="lobby-head">
        <h2>Pick a game</h2>
        <p className="muted">
          {isHost ? 'You’re the host — choose a game and hit start.' : `Waiting for ${host?.name ?? 'the host'} to pick a game…`}
        </p>
      </div>

      <div className="game-grid">
        {GAME_METAS.map((g) => {
          const fits = online >= g.minPlayers;
          const active = room.selectedGame === g.id;
          return (
            <UnstyledButton
              key={g.id}
              className={`game-card ${active ? 'active' : ''} ${fits ? '' : 'dim'}`}
              onClick={() => pick(g.id)}
              disabled={!isHost}
              aria-pressed={active}
            >
              <span className="game-icon" aria-hidden>
                {g.icon}
              </span>
              <span className="game-name">{g.name}</span>
              <span className="game-desc">{g.description}</span>
              <span className="game-players">{playerCountLabel(g)}</span>
            </UnstyledButton>
          );
        })}
      </div>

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
