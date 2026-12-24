import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import {
  FAKE_MAX,
  REVEAL_INTRO_MS,
  REVEAL_STEP_MS,
  type ChoiceView,
  type FakeView,
} from "../../../shared/games/fakeout.ts";
import type { GameProps } from "./types.ts";
import { canManage } from "../../../shared/roles.ts";
import { useCountdown, useMoveSound, useTurnAlert } from "./common.tsx";
import { play } from "../sound.ts";
import "./fakeout.css";

type Props = GameProps<FakeView>;
type NameOf = (id: string) => string;
type ColorOf = (id: string) => string;

const PHASE_TITLE: Record<FakeView["phase"], string> = {
  write: "Write a fake",
  pick: "Find the truth",
  reveal: "The reveal",
  over: "Final scores",
};

export function FakeOut({ view: v, room, me, send, nameOf }: Props) {
  const ms = useCountdown(v.deadline);
  const secs = ms == null ? null : Math.ceil(ms / 1000);
  const isHost = canManage(room, me);
  const player = v.role === "player";
  const colorOf: ColorOf = (id) =>
    room.players.find((p) => p.id === id)?.color ?? "var(--text-3)";

  const needMe =
    player &&
    ((v.phase === "write" && !v.myFake) || (v.phase === "pick" && !v.myPick));
  useTurnAlert(needMe);
  useMoveSound(`${v.round}:${v.wrote.length}:${v.picked.length}`, "move");
  useMoveSound(
    `${v.round}:${v.phase}`,
    v.phase === "reveal" ? "capture" : null,
  );

  let hint = "";
  if (v.phase === "write")
    hint = `${v.wrote.length} of ${v.order.length} written`;
  else if (v.phase === "pick")
    hint = `${v.picked.length} of ${v.order.length} picked`;
  else if (v.phase === "reveal")
    hint = v.round >= v.rounds ? "Final scores next" : "Next round soon";
  const pct =
    ms != null && v.phaseMs > 0
      ? Math.max(0, Math.min(100, (ms / v.phaseMs) * 100))
      : 0;
  const urgent =
    secs != null && secs <= 5 && (v.phase === "write" || v.phase === "pick");
  // The reveal is paced by the clock: one answer every REVEAL_STEP_MS, then the scores.
  const elapsed =
    v.phase === "reveal"
      ? ms == null
        ? 0
        : Math.max(0, v.phaseMs - ms)
      : Infinity;
  const revealEnd = REVEAL_INTRO_MS + REVEAL_STEP_MS * v.revealOrder.length;
  const scoresIn = elapsed >= revealEnd;

  return (
    <div className="fo">
      <header className="fo-head card" aria-live="polite">
        <span className="fo-round">
          Round {Math.min(v.round, v.rounds)}/{v.rounds}
        </span>
        <div className="fo-phase">
          <strong>{PHASE_TITLE[v.phase]}</strong>
          {hint && <span className="muted small">{hint}</span>}
        </div>
        {secs != null && v.phase !== "over" && (
          <span
            className={`fo-clock ${urgent ? "urgent" : ""}`}
            aria-label={`${secs} seconds left`}
          >
            {secs}s
          </span>
        )}
        {v.deadline != null && v.phase !== "over" && (
          <span className="fo-bar" aria-hidden>
            <span style={{ width: `${pct}%` }} />
          </span>
        )}
      </header>

      {v.phase === "over" && (
        <Podium v={v} nameOf={nameOf} colorOf={colorOf} me={me} />
      )}

      <div className="fo-grid">
        <div className="fo-main">
          {v.phase !== "over" && (
            <PromptCard
              v={v}
              filled={
                v.phase === "reveal" &&
                elapsed >= revealEnd - REVEAL_STEP_MS + 1200
              }
            />
          )}
          {v.phase === "write" && (
            <WritePanel v={v} send={send} player={player} isHost={isHost} />
          )}
          {v.phase === "pick" && (
            <PickPanel v={v} send={send} player={player} isHost={isHost} />
          )}
          {v.phase === "reveal" && (
            <Reveal
              v={v}
              elapsed={elapsed}
              me={me}
              send={send}
              player={player}
              isHost={isHost}
              nameOf={nameOf}
              colorOf={colorOf}
            />
          )}
          {v.phase === "over" && v.history.length > 0 && <History v={v} />}
        </div>
        <Scoreboard
          v={v}
          scoresIn={scoresIn}
          me={me}
          nameOf={nameOf}
          colorOf={colorOf}
        />
      </div>
    </div>
  );
}

// ---------- prompt ----------

function PromptCard({ v, filled }: { v: FakeView; filled: boolean }) {
  const [before, after = ""] = v.prompt.split("___");
  return (
    <section className="fo-prompt card" key={v.round}>
      <span className="fo-label">Fill in the blank</span>
      <p className="fo-q">
        {before}
        <span className={`fo-blank ${filled ? "filled" : ""}`}>
          {filled && v.answer ? (
            <span className="fo-blank-a">{v.answer}</span>
          ) : (
            <span aria-label="blank">???</span>
          )}
        </span>
        {after}
      </p>
    </section>
  );
}

// ---------- write ----------

function WritePanel({
  v,
  send,
  player,
  isHost,
}: {
  v: FakeView;
  send: Props["send"];
  player: boolean;
  isHost: boolean;
}) {
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const showForm = player && (!v.myFake || editing);
  useEffect(() => {
    if (showForm && window.matchMedia?.("(hover: hover)").matches)
      ref.current?.focus();
  }, [showForm]);
  useEffect(() => {
    setText("");
    setEditing(false);
  }, [v.round]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    const r = await send({ type: "fake", text });
    setBusy(false);
    if (r.ok) {
      setEditing(false);
      play("click");
    }
  };

  return (
    <section className={`fo-panel card ${showForm ? "act" : ""}`}>
      {showForm ? (
        <form className="fo-form" onSubmit={submit}>
          <label htmlFor="fo-fake">
            <strong>Make up an answer that sounds true.</strong>{" "}
            <span className="muted small">
              Fool your friends — but don’t write the real one!
            </span>
          </label>
          <div className="fo-row">
            <input
              id="fo-fake"
              ref={ref}
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={FAKE_MAX}
              autoComplete="off"
              enterKeyHint="send"
              placeholder="Your fake answer"
            />
            <button className="btn btn-primary" disabled={!text.trim() || busy}>
              {v.myFake ? "Update" : "Submit"}
            </button>
            {v.myFake && (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => setEditing(false)}
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      ) : player ? (
        <div className="fo-row">
          <p className="fo-mine">
            Your fake: <strong>“{v.myFake}”</strong>
          </p>
          <button
            className="btn btn-ghost"
            onClick={() => {
              setText(v.myFake ?? "");
              setEditing(true);
            }}
          >
            Change it
          </button>
        </div>
      ) : (
        <p className="muted">
          {v.role === "waiting" ? "You’re in from the next round. " : ""}Players
          are writing their fakes…
        </p>
      )}
      {player && v.myFake && !editing && (
        <p className="muted small">Waiting for the others…</p>
      )}
      {isHost && (
        <div className="fo-row">
          <button
            className="btn btn-ghost btn-xs"
            onClick={() => send({ type: "skip" })}
          >
            Stop writing now
          </button>
        </div>
      )}
    </section>
  );
}

// ---------- pick ----------

function PickPanel({
  v,
  send,
  player,
  isHost,
}: {
  v: FakeView;
  send: Props["send"];
  player: boolean;
  isHost: boolean;
}) {
  return (
    <section className={`fo-panel card ${player && !v.myPick ? "act" : ""}`}>
      <p>
        <strong>
          {player ? "Which one is real?" : "Players are hunting for the truth…"}
        </strong>{" "}
        {player && (
          <span className="muted small">
            You can change your pick until everyone has chosen.
          </span>
        )}
      </p>
      <div className="fo-choices" role="group" aria-label="Answers">
        {v.choices.map((c, i) => {
          const sel = v.myPick === c.id;
          return (
            <button
              key={c.id}
              className={`fo-choice ${sel ? "sel" : ""} ${c.mine ? "mine" : ""}`}
              style={{ animationDelay: `${i * 60}ms` }}
              disabled={!player || c.mine}
              aria-pressed={sel}
              onClick={() => {
                if (sel) return;
                play("click");
                send({ type: "pick", choice: c.id });
              }}
            >
              <span className="fo-choice-text">{c.text}</span>
              {c.mine && <span className="fo-tag">your fake</span>}
              {sel && <span className="fo-tag pick">your pick</span>}
            </button>
          );
        })}
      </div>
      {isHost && (
        <div className="fo-row">
          <button
            className="btn btn-ghost btn-xs"
            onClick={() => send({ type: "skip" })}
          >
            Reveal now
          </button>
        </div>
      )}
    </section>
  );
}

// ---------- reveal ----------

function Reveal({
  v,
  elapsed,
  me,
  send,
  player,
  isHost,
  nameOf,
  colorOf,
}: {
  v: FakeView;
  elapsed: number;
  me: string;
  send: Props["send"];
  player: boolean;
  isHost: boolean;
  nameOf: NameOf;
  colorOf: ColorOf;
}) {
  const byId = new Map(v.choices.map((c) => [c.id, c]));
  const ordered = v.revealOrder
    .map((id) => byId.get(id))
    .filter((c): c is ChoiceView => !!c);
  const end = REVEAL_INTRO_MS + REVEAL_STEP_MS * ordered.length;
  const ready = v.ready.includes(me);
  const gains = v.points
    ? Object.entries(v.points)
        .filter(([, n]) => n > 0)
        .sort((a, b) => b[1] - a[1])
    : [];
  const nobody = v.choices.length <= 1;
  return (
    <section className="fo-panel card fo-reveal">
      {nobody && (
        <p className="muted">
          Nobody wrote a fake this round, so there was nothing to pick.
        </p>
      )}
      <ol className="fo-cards">
        {ordered.map((c, i) => {
          if (elapsed < REVEAL_INTRO_MS + i * REVEAL_STEP_MS) return null;
          const picked = c.pickedBy ?? [];
          const fooled = (c.authors ?? []).length > 0 && picked.length > 0;
          return (
            <li key={c.id} className={`fo-card ${c.truth ? "truth" : "fake"}`}>
              <div className="fo-card-top">
                <span className="fo-card-text">{c.text}</span>
                <span
                  className={`fo-stamp ${c.truth ? "truth" : "fake"}`}
                  style={{ animationDelay: "1100ms" }}
                >
                  {c.truth ? "The truth!" : "Fake"}
                </span>
              </div>
              <div className="fo-card-meta">
                <span className="fo-who" style={{ animationDelay: "450ms" }}>
                  {picked.length === 0 ? (
                    <span className="muted small">Nobody picked this</span>
                  ) : (
                    <>
                      <span className="muted small">Picked by</span>
                      {picked.map((p) => (
                        <span
                          key={p}
                          className={`fo-pill ${p === me ? "me" : ""}`}
                          style={
                            { ["--pc" as string]: colorOf(p) } as CSSProperties
                          }
                        >
                          {nameOf(p)}
                        </span>
                      ))}
                    </>
                  )}
                </span>
                {!c.truth && (c.authors ?? []).length > 0 && (
                  <span className="fo-who" style={{ animationDelay: "1100ms" }}>
                    <span className="muted small">Written by</span>
                    {(c.authors ?? []).map((p) => (
                      <span
                        key={p}
                        className={`fo-pill author ${p === me ? "me" : ""}`}
                        style={
                          { ["--pc" as string]: colorOf(p) } as CSSProperties
                        }
                      >
                        {nameOf(p)}
                        {fooled && (
                          <b> +{picked.filter((x) => x !== p).length}</b>
                        )}
                      </span>
                    ))}
                  </span>
                )}
                {c.truth && picked.length > 0 && (
                  <span className="fo-who" style={{ animationDelay: "1100ms" }}>
                    <span className="fo-plus">+2 each</span>
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {elapsed >= end && (
        <div className="fo-gains">
          {gains.length > 0 ? (
            gains.map(([id, n]) => (
              <span
                key={id}
                className={`chip ${id === me ? "fo-gain-me" : ""}`}
              >
                {nameOf(id)} +{n}
              </span>
            ))
          ) : (
            <span className="muted small">No points this round.</span>
          )}
        </div>
      )}
      <div className="fo-row">
        {player && (
          <button
            className={`btn ${ready ? "" : "btn-primary"}`}
            onClick={() => send({ type: "ready", ready: !ready })}
            aria-pressed={ready}
          >
            {ready ? "✓ Ready" : "Next"}
          </button>
        )}
        {isHost && (
          <button
            className="btn btn-ghost"
            onClick={() => send({ type: "skip" })}
          >
            {v.round >= v.rounds ? "Show final scores" : "Next round now"}
          </button>
        )}
        <span className="muted small fo-count">
          {v.ready.length}/{v.order.length} ready
        </span>
      </div>
    </section>
  );
}

// ---------- side ----------

function Scoreboard({
  v,
  scoresIn,
  me,
  nameOf,
  colorOf,
}: {
  v: FakeView;
  scoresIn: boolean;
  me: string;
  nameOf: NameOf;
  colorOf: ColorOf;
}) {
  const everyone = [
    ...v.order,
    ...v.waiting.filter((p) => !v.order.includes(p)),
  ];
  // During the reveal, this round's points only land once every answer has been shown.
  const pending = (id: string) => (scoresIn ? 0 : (v.points?.[id] ?? 0));
  const rows = everyone
    .map((id) => ({ id, pts: (v.scores[id] ?? 0) - pending(id) }))
    .sort((a, b) => b.pts - a.pts);
  return (
    <aside className="fo-side card" aria-label="Scores">
      <h3 className="fo-label">Players</h3>
      <ul className="fo-score">
        {rows.map(({ id, pts }) => {
          const waiting = !v.order.includes(id);
          let status = "";
          if (waiting) status = "next round";
          else if (v.phase === "write")
            status = v.wrote.includes(id) ? "✓ written" : "writing…";
          else if (v.phase === "pick")
            status = v.picked.includes(id) ? "✓ picked" : "picking…";
          else if (v.phase === "reveal" && v.ready.includes(id))
            status = "ready";
          const delta = scoresIn ? v.points?.[id] : 0;
          return (
            <li
              key={id}
              className={`${id === me ? "me" : ""} ${waiting ? "waiting" : ""}`}
              style={{ ["--pc" as string]: colorOf(id) } as CSSProperties}
            >
              <span className="fo-dot" />
              <span className="fo-name">
                {nameOf(id)}
                {id === me && <span className="muted small"> (you)</span>}
              </span>
              {status && (
                <span
                  className={`fo-status ${status.startsWith("✓") ? "done" : ""}`}
                >
                  {status}
                </span>
              )}
              <span className="fo-pts">
                {pts}
                {delta ? <span className="fo-delta">+{delta}</span> : null}
              </span>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

// ---------- end ----------

function Podium({
  v,
  nameOf,
  colorOf,
  me,
}: {
  v: FakeView;
  nameOf: NameOf;
  colorOf: ColorOf;
  me: string;
}) {
  const everyone = [
    ...v.order,
    ...v.waiting.filter((p) => !v.order.includes(p)),
  ];
  const ranked = everyone
    .map((id) => ({ id, pts: v.scores[id] ?? 0 }))
    .sort((a, b) => b.pts - a.pts);
  const steps = [...new Set(ranked.map((r) => r.pts))].slice(0, 3);
  const blocks = steps.map((pts) => ({
    pts,
    ids: ranked.filter((r) => r.pts === pts).map((r) => r.id),
  }));
  const shown =
    blocks.length >= 2 ? [blocks[1], blocks[0], ...blocks.slice(2)] : blocks;
  const medal = ["🥇", "🥈", "🥉"];
  return (
    <section className="fo-podium card">
      <h3>{v.endedEarly ? "Game ended early" : "Biggest fibbers"}</h3>
      <div className="fo-steps">
        {shown.map((b) => {
          const place = steps.indexOf(b.pts);
          return (
            <div key={b.pts} className={`fo-step s${place + 1}`}>
              <div className="fo-step-names">
                {b.ids.map((id) => (
                  <span
                    key={id}
                    className={`fo-step-name ${id === me ? "me" : ""}`}
                    style={{ ["--pc" as string]: colorOf(id) } as CSSProperties}
                  >
                    <span className="fo-dot" />
                    {nameOf(id)}
                  </span>
                ))}
              </div>
              <div className="fo-block">
                <span className="fo-medal" aria-hidden>
                  {medal[place]}
                </span>
                <span className="fo-block-pts">{b.pts} pts</span>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function History({ v }: { v: FakeView }) {
  return (
    <details className="fo-history card" open>
      <summary>The facts you saw</summary>
      <ol>
        {v.history.map((h) => {
          const [before, after = ""] = h.prompt.split("___");
          return (
            <li key={h.round}>
              {before}
              <strong className="fo-hist-a">{h.answer}</strong>
              {after}
            </li>
          );
        })}
      </ol>
    </details>
  );
}
