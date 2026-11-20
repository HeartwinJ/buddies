import { useEffect, useMemo, useRef, useState } from 'react';
import type { JigsawEvent, JigsawView } from '../../../shared/games/jigsaw.ts';
import { act, actVolatile, onGameEvent } from '../net.ts';
import { toast } from '../ui.ts';
import type { GameComponent, GameProps } from './types.ts';
import { JigsawEngine } from './jigsaw/engine.ts';
import { JigsawLobby } from './jigsaw/JigsawLobby.tsx';
import './jigsaw.css';

function fmtTime(ms: number) {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function JigsawGame({ view, room, me, seats, nameOf }: GameProps<JigsawView>) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<JigsawEngine | null>(null);
  const [loaded, setLoaded] = useState(0);
  const [preview, setPreview] = useState(false);
  const [ghost, setGhost] = useState(false);
  const [help, setHelp] = useState(false);
  const [showDone, setShowDone] = useState(true);
  const [, tick] = useState(0);
  const seated = seats.includes(me);

  useEffect(() => {
    const engine = new JigsawEngine(canvasRef.current!, {
      act: (a) => act(a),
      actVolatile: (a) => actVolatile(a),
      toast: (m) => toast(m),
      onLoad: (p) => setLoaded(p),
    });
    engineRef.current = engine;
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
    engineRef.current?.setGhost(ghost);
  }, [ghost]);

  useEffect(() => {
    if (view.done) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [view.done]);

  const n = view.rows * view.cols;
  const pct = n > 1 ? Math.round(((n - view.groups.length) / (n - 1)) * 100) : 100;
  const elapsed = view.elapsed + (view.running ? Date.now() - receivedAt : 0);
  const helper = (t: 'scatter' | 'edges') => async () => {
    const r = await act({ t });
    if (!r.ok) toast(r.error);
  };
  const stats = Object.entries(view.stats).sort((a, b) => b[1] - a[1]);
  const colorOf = (id: string) => room.players.find((p) => p.id === id)?.color ?? '#888';

  return (
    <div className="jg">
      <canvas ref={canvasRef} className="jg-canvas" aria-label="Jigsaw table" />

      <div className="jg-toolbar" role="toolbar">
        <button className="jg-btn" onClick={() => engineRef.current?.fit()} title="Fit table to screen (0)">
          ⤢<span className="jg-label">Fit</span>
        </button>
        <button className="jg-btn" onClick={() => engineRef.current?.zoomBy(1.3)} title="Zoom in (+)" aria-label="Zoom in">
          ＋
        </button>
        <button className="jg-btn" onClick={() => engineRef.current?.zoomBy(1 / 1.3)} title="Zoom out (−)" aria-label="Zoom out">
          －
        </button>
        <button className={`jg-btn ${preview ? 'on' : ''}`} onClick={() => setPreview((p) => !p)} title="Show the picture">
          🖼<span className="jg-label">Preview</span>
        </button>
        <button className={`jg-btn ${ghost ? 'on' : ''}`} onClick={() => setGhost((g) => !g)} title="Faint picture inside the frame">
          ◐<span className="jg-label">Ghost</span>
        </button>
        {seated && !view.done && (
          <>
            <button className="jg-btn" onClick={helper('scatter')} title="Spread out the loose pieces">
              ⁂<span className="jg-label">Scatter</span>
            </button>
            <button className="jg-btn" onClick={helper('edges')} title="Move edge pieces to the left side">
              ▣<span className="jg-label">Edges</span>
            </button>
          </>
        )}
        <button className={`jg-btn ${help ? 'on' : ''}`} onClick={() => setHelp((h) => !h)} title="Controls" aria-label="Controls">
          ?
        </button>
      </div>

      <div className="jg-info" aria-live="off">
        <span title="Time">⏱ {fmtTime(elapsed)}</span>
        <span title={`${view.groups.length} groups left`}>🧩 {pct}%</span>
      </div>

      {help && (
        <div className="jg-help" onClick={() => setHelp(false)}>
          <strong>Controls</strong>
          <ul>
            <li>Drag a piece to move it; drop it next to its neighbour to join them.</li>
            <li>Drag empty space to pan; scroll or pinch to zoom.</li>
            {view.rotation && <li>Rotate: right-click, press R, or double-tap a piece.</li>}
            <li>Edges moves border pieces to the left; Scatter spreads loose pieces out.</li>
          </ul>
        </div>
      )}

      {preview && (
        <button className="jg-preview" onClick={() => setPreview(false)} title="Hide preview">
          <img src={view.img.url} alt="Puzzle preview" />
        </button>
      )}

      {loaded < 1 && <div className="jg-loading">Cutting pieces… {Math.round(loaded * 100)}%</div>}

      {view.done && showDone && (
        <div className="jg-done card">
          <button className="btn btn-ghost btn-xs jg-done-x" onClick={() => setShowDone(false)} aria-label="Close">
            ✕
          </button>
          <strong className="jg-done-title">Puzzle complete! 🎉</strong>
          <div className="muted small">
            {n} pieces · {fmtTime(view.elapsed)}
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
