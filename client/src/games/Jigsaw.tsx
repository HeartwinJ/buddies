import { useEffect, useMemo, useRef, useState } from 'react';
import { formatDuration, type JigsawEvent, type JigsawView } from '../../../shared/games/jigsaw.ts';
import { act, actVolatile, onGameEvent } from '../net.ts';
import { toast } from '../ui.ts';
import type { GameComponent, GameProps } from './types.ts';
import { JigsawEngine, type Holder } from './jigsaw/engine.ts';
import { JigsawLobby } from './jigsaw/JigsawLobby.tsx';
import { createPointerSender, RemotePointers, type PointerProjection } from './pointer.tsx';
import './jigsaw.css';

/** How long the completion animation runs before the summary card appears. */
const WIN_CARD_DELAY_MS = 1700;
/** Live pointers: everyone at the table shares theirs all the time (~12 Hz), and idle ones fade out. */
const POINTER_MS = 80;
const POINTER_IDLE_MS = 5000;

function JigsawGame({ view, room, me, seats, nameOf }: GameProps<JigsawView>) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const infoRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<JigsawEngine | null>(null);
  const [loaded, setLoaded] = useState(0);
  const [preview, setPreview] = useState(false);
  const [ghost, setGhost] = useState(false);
  const [help, setHelp] = useState(false);
  const [more, setMore] = useState(false);
  const [holders, setHolders] = useState<Holder[]>([]);
  const [project, setProject] = useState<PointerProjection>();
  // Finished before we arrived: show the card right away; finished live: after the animation.
  const [showDone, setShowDone] = useState(view.done);
  const [, tick] = useState(0);
  const seated = seats.includes(me);

  useEffect(() => {
    const ptr = createPointerSender('jigsaw', POINTER_MS);
    const engine = new JigsawEngine(canvasRef.current!, {
      act: (a) => act(a),
      actVolatile: (a) => actVolatile(a),
      pointer: (pos, tap) => (pos ? ptr.move(pos, { tap }) : ptr.hide()),
      toast: (m) => toast(m),
      onLoad: (p) => setLoaded(p),
      onHolders: (h) => setHolders(h),
    });
    engine.setHud(() => [toolbarRef.current, infoRef.current, doneRef.current]);
    engineRef.current = engine;
    setProject(() => engine.projectPointer);
    const off = onGameEvent((e) => engine.onEvent(e as JigsawEvent));
    return () => {
      off();
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setPlayers(room.players, me, seated);
  }, [room.players, me, seated]);

  const receivedAt = useMemo(() => Date.now(), [view]);
  useEffect(() => {
    engineRef.current?.setView(view);
  }, [view]);

  useEffect(() => {
    engineRef.current?.hudChanged();
  }, [showDone]);

  useEffect(() => {
    engineRef.current?.setGhost(ghost);
  }, [ghost]);

  useEffect(() => {
    if (!view.done) {
      setShowDone(false);
      const id = setInterval(() => tick((n) => n + 1), 1000);
      return () => clearInterval(id);
    }
    const t = setTimeout(() => setShowDone(true), WIN_CARD_DELAY_MS);
    return () => clearTimeout(t);
  }, [view.done]);

  const n = view.rows * view.cols;
  const pct = n > 1 ? Math.round(((n - view.groups.length) / (n - 1)) * 100) : 100;
  const elapsed = view.elapsed + (view.running ? Date.now() - receivedAt : 0);
  const helper = (t: 'scatter' | 'edges') => async () => {
    setMore(false);
    const r = await act({ t });
    if (!r.ok) toast(r.error);
  };
  const stats = Object.entries(view.stats).sort((a, b) => b[1] - a[1]);
  const player = (id: string) => room.players.find((p) => p.id === id);
  const colorOf = (id: string) => player(id)?.color ?? '#888';

  // Less-used tools: inline on wide screens, in the "more" menu on phones.
  const extras = (
    <>
      <button className="jg-btn jg-zoom" onClick={() => engineRef.current?.zoomBy(1.3)} title="Zoom in (+)" aria-label="Zoom in">
        ＋
      </button>
      <button className="jg-btn jg-zoom" onClick={() => engineRef.current?.zoomBy(1 / 1.3)} title="Zoom out (−)" aria-label="Zoom out">
        －
      </button>
      {seated && !view.done && (
        <>
          <button className="jg-btn" onClick={helper('scatter')} title="Spread out the loose pieces">
            🔀<span className="jg-label">Scatter</span>
          </button>
          <button className="jg-btn" onClick={helper('edges')} title="Move edge pieces to the left side">
            🧱<span className="jg-label">Edges</span>
          </button>
        </>
      )}
      <button
        className={`jg-btn ${help ? 'on' : ''}`}
        onClick={() => (setHelp((h) => !h), setMore(false))}
        title="Controls"
        aria-label="Controls"
      >
        ?<span className="jg-label jg-menu-only">Controls</span>
      </button>
    </>
  );

  return (
    <div className="jg">
      <canvas ref={canvasRef} className="jg-canvas" aria-label="Jigsaw table" />
      {project && !view.done && <RemotePointers surface="jigsaw" project={project} idleMs={POINTER_IDLE_MS} layerClass="jg-ptrs" />}

      <div className="jg-toolbar" role="toolbar" ref={toolbarRef}>
        <button className="jg-btn" onClick={() => engineRef.current?.fitToggle()} title="Fit to screen (0) — press again to switch between table and picture">
          ⤢<span className="jg-label">Fit</span>
        </button>
        <button className={`jg-btn ${preview ? 'on' : ''}`} onClick={() => setPreview((p) => !p)} title="Show the picture">
          🖼️<span className="jg-label">Preview</span>
        </button>
        <button className={`jg-btn ${ghost ? 'on' : ''}`} onClick={() => setGhost((g) => !g)} title="Faint picture inside the frame">
          👻<span className="jg-label">Ghost</span>
        </button>
        <span className="jg-extras">{extras}</span>
        <button className={`jg-btn jg-more ${more ? 'on' : ''}`} onClick={() => setMore((m) => !m)} aria-label="More tools" aria-expanded={more}>
          ⋯
        </button>
      </div>
      {more && (
        <div className="jg-menu" role="menu">
          {extras}
        </div>
      )}

      <div className="jg-side">
        <div className="jg-info" aria-live="off" ref={infoRef}>
          <span title="Time">⏱ {formatDuration(elapsed)}</span>
          <span title={`${view.groups.length} groups left`}>🧩 {pct}%</span>
        </div>
        {holders.length > 0 && !view.done && (
          <ul className="jg-holders" aria-label="Who is holding pieces">
            {holders.map((h) => (
              <li key={h.id}>
                <button className="jg-holder" onClick={() => engineRef.current?.focusHolder(h.id)} title="Show where">
                  <span className="jg-dot" style={{ background: colorOf(h.id) }} />
                  <span className="jg-holder-name">{player(h.id)?.name ?? 'Someone'}</span>
                  <span className="jg-holder-n">{h.pieces === 1 ? '1 piece' : `${h.pieces} pieces`}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {help && (
        <div className="jg-help" onClick={() => setHelp(false)}>
          <strong>Controls</strong>
          <ul>
            <li>Drag a piece to move it; drop it next to its neighbour to join them.</li>
            <li>Drag empty space to pan; scroll or pinch to zoom.</li>
            {view.rotation && <li>Rotate: right-click or press R; on touch, long-press or double-tap a piece.</li>}
            <li>Edges moves border pieces to the left; Scatter spreads loose pieces out.</li>
            <li>Fit twice switches between the whole table and the picture.</li>
          </ul>
        </div>
      )}

      {preview && (
        <button className="jg-preview" onClick={() => setPreview(false)} title="Hide preview">
          <img src={view.img.url} alt="Puzzle preview" />
        </button>
      )}

      {loaded < 1 && !view.done && <div className="jg-loading">Cutting pieces… {Math.round(loaded * 100)}%</div>}

      {view.done && showDone && (
        <div className="jg-done card" ref={doneRef}>
          <button className="btn btn-ghost btn-xs jg-done-x" onClick={() => setShowDone(false)} aria-label="Close">
            ✕
          </button>
          <strong className="jg-done-title">Puzzle complete! 🎉</strong>
          <div className="muted small">
            {n} pieces · {formatDuration(view.elapsed)}
          </div>
          {stats.length > 0 && (
            <ul className="jg-stats">
              {stats.map(([id, k]) => (
                <li key={id}>
                  <span className="jg-dot" style={{ background: colorOf(id) }} />
                  <span className="jg-stat-name">{nameOf(id) === '?' ? 'Someone' : nameOf(id)}</span>
                  <span className="jg-stat-n">{k} pieces connected</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export const Jigsaw: GameComponent = Object.assign(JigsawGame, { fullBleed: true, LobbyExtras: JigsawLobby });
