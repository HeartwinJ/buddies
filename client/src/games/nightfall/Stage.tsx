/**
 * The top of the Nightfall screen: plays the cutscene that bridges two phases, then shrinks it into the banner
 * (same village, same sky), where the sun or moon crossing the sky is the phase timer.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ActionIcon, Tooltip } from '@mantine/core';
import { IconWind, IconWindOff } from '@tabler/icons-react';
import type { NfView } from '../../../../shared/games/nightfall.ts';
import { Skyline, Town } from './Village.tsx';
import type { Scene } from './scenes.ts';

export type Look = 'dusk' | 'night' | 'day' | 'sunset' | 'crimson' | 'blood' | 'violet';

export function lookOf(v: NfView): Look {
  switch (v.phase) {
    case 'roles':
      return 'dusk';
    case 'night':
      return 'night';
    case 'day':
      return 'day';
    case 'vote':
      return 'sunset';
    case 'verdict':
      return 'crimson';
    default:
      return v.winner === 'village' ? 'day' : v.winner === 'shades' ? 'blood' : v.winner === 'trickster' ? 'violet' : 'dusk';
  }
}

const ORB: Record<Look, 'sun' | 'sun low' | 'moon' | 'moon blood' | null> = {
  dusk: 'moon',
  night: 'moon',
  day: 'sun',
  sunset: 'sun low',
  crimson: null,
  blood: 'moon blood',
  violet: null,
};

/**
 * The banner's sky arc (percent of the arc box): from x0, just right of the title, to the right edge.
 * cy sets its height; phones use a flatter arc that passes under the clock.
 */
function arcPath(x0: number, cy: number, w: number, h: number) {
  const mx = (x0 + 97) / 2;
  // The path is drawn in real pixels (w × h) so its dashes and the progress stroke keep their length.
  const P = (x: number, y: number) => `${((x * w) / 100).toFixed(1)} ${((y * h) / 100).toFixed(1)}`;
  return {
    d: `M${P(x0, 95)} Q${P(mx, cy)} ${P(97, 95)}`,
    at(t: number): [number, number] {
      const a = (1 - t) ** 2;
      const b = 2 * (1 - t) * t;
      const c = t * t;
      return [a * x0 + b * mx + c * 97, a * 95 + b * cy + c * 95];
    },
  };
}

const EASE = [0.65, 0, 0.35, 1] as const;

function useWidth(ref: React.RefObject<HTMLElement | null>) {
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

export interface StageProps {
  v: NfView;
  scene: Scene | null;
  /** Bumps for each scene so consecutive scenes cross-fade. */
  sceneKey: number;
  onSkip: () => void;
  colorOf: (id: string) => string;
  kicker: string;
  title: string;
  chips?: ReactNode;
  /** Timer: remaining ms (null = no timer) and progress 0..1. */
  remaining: number | null;
  progress: number;
  urgent: boolean;
  ambience: boolean;
  onAmbience: () => void;
}

export function Stage({ v, scene, sceneKey, onSkip, colorOf, kicker, title, chips, remaining, progress, urgent, ambience, onAmbience }: StageProps) {
  const ref = useRef<HTMLElement>(null);
  const width = useWidth(ref);
  const phone = width > 0 && width < 560;
  const vh = typeof window === 'undefined' ? 800 : window.innerHeight;
  const sceneH = Math.round(Math.min(Math.max(width * (phone ? 0.95 : 0.5625), 260), vh * 0.66));
  const bannerH = phone ? 150 : 196;
  const look = lookOf(v);

  // Bring the scene into view when one starts (the game area may be scrolled down).
  useEffect(() => {
    if (!scene) return;
    const root = ref.current?.closest<HTMLElement>('.room-main');
    if (root && root.scrollTop > 0) root.scrollTo({ top: 0, behavior: 'smooth' });
  }, [scene, sceneKey]);

  const secs = remaining == null ? null : Math.ceil(remaining / 1000);
  const clock = secs == null ? null : secs >= 60 ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}` : `0:${String(secs).padStart(2, '0')}`;
  const orb = ORB[look];
  // Measure the title block so the arc (and the orb riding it) never crosses the text.
  const txt = useRef<HTMLDivElement>(null);
  const [txtW, setTxtW] = useState(0);
  useLayoutEffect(() => {
    if (!scene && txt.current) setTxtW(txt.current.getBoundingClientRect().width);
  }, [scene, title, kicker, width]);
  const x0 = width ? Math.min(Math.max(((txtW + 16 + 28) / width) * 100, 3), phone ? 58 : 62) : 40;
  const arcW = width || 1000;
  const arcH = Math.round(bannerH * 0.72);
  const arc = arcPath(x0, phone ? 30 : -50, arcW, arcH);
  const [ox, oy] = arc.at(v.phase === 'over' ? 0.5 : Math.min(Math.max(progress, 0), 0.98));

  return (
    <motion.section
      ref={ref}
      className={`nf-stage ${scene ? 'is-scene' : 'is-banner'}`}
      initial={false}
      animate={{ height: width ? (scene ? sceneH : bannerH) : undefined }}
      transition={{ duration: 0.8, ease: EASE }}
      onClick={scene ? onSkip : undefined}
      aria-label={scene ? `${scene.title}. Tap to skip.` : `${kicker}: ${title}`}
      role={scene ? 'button' : undefined}
      tabIndex={scene ? 0 : undefined}
      onKeyDown={scene ? (e) => (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') && (e.preventDefault(), onSkip()) : undefined}
    >
      <AnimatePresence initial={false}>
        {scene ? (
          <motion.div
            key={`scene-${sceneKey}`}
            className={`nf-scene sc-${scene.id}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.45 }}
          >
            <SceneLayers scene={scene} colorOf={colorOf} />
          </motion.div>
        ) : (
          <motion.div
            key="banner"
            className={`nf-banner look-${look} ${clock ? 'has-clock' : ''}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.6, delay: 0.15 }}
          >
            <div className="nf-sky" />
            {(look === 'night' || look === 'dusk' || look === 'blood' || look === 'violet') && <div className="nf-stars" />}
            <svg className="nf-arc" viewBox={`0 0 ${arcW} ${arcH}`} preserveAspectRatio="none" aria-hidden>
              <path d={arc.d} />
              {remaining != null && <path className="done" pathLength={1} style={{ strokeDasharray: `${Math.min(Math.max(progress, 0), 1)} 1` }} d={arc.d} />}
            </svg>
            {orb && <div className={`nf-orb ${orb}`} style={{ left: `${ox}%`, top: `${oy * 0.72}%` }} />}
            <Skyline />
            {urgent && <div className="nf-urgent" aria-hidden />}
            <div className="nf-btxt" ref={txt}>
              <small>{kicker}</small>
              <h2>{title}</h2>
              {chips}
            </div>
            <div className="nf-bside">
              <Tooltip label={ambience ? 'Turn ambience off' : 'Turn ambience on'} withArrow>
                <ActionIcon
                  className="nf-amb"
                  variant="subtle"
                  size="lg"
                  aria-label={ambience ? 'Ambience on' : 'Ambience off'}
                  aria-pressed={ambience}
                  onClick={(e) => {
                    e.stopPropagation();
                    onAmbience();
                  }}
                >
                  {ambience ? <IconWind size={18} /> : <IconWindOff size={18} />}
                </ActionIcon>
              </Tooltip>
              {clock && (
                <span className={`nf-clock ${urgent ? 'urgent' : ''}`} role="timer" aria-label={`${secs} seconds left`}>
                  {clock}
                </span>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  );
}

// ---------- cutscene layers (the animations themselves are CSS keyframes in stage.css) ----------

const TORCHES = [18, 47, 78];
const LANTERNS = Array.from({ length: 12 }, (_, i) => i);
const EYES: [number, number][] = [
  [14, 70],
  [33, 66],
  [52, 74],
  [70, 68],
  [88, 72],
];
const SUITS = '♠♥♦♣♠♥♦♣♠♥'.split('');

function SceneLayers({ scene, colorOf }: { scene: Scene; colorOf: (id: string) => string }) {
  const id = scene.id;
  const orb =
    id === 'nightfall' || id === 'intro'
      ? 'moon'
      : id === 'taken' || id === 'safe' || id === 'village' || id === 'gather'
        ? 'sun'
        : id === 'shades'
          ? 'moon blood'
          : null;
  return (
    <>
      <div className="nf-sky a" />
      <div className="nf-sky b" />
      <div className="nf-stars" />
      {id === 'village' && <div className="nf-rays" />}
      {orb && <div className={`nf-orb ${orb}`} />}
      <Town />
      {id === 'taken' && <div className="nf-flash" />}
      {id === 'intro' && <div className="nf-fog" />}
      {(id === 'banished' || id === 'spared' || id === 'gather') &&
        TORCHES.map((x, i) => <div key={x} className="nf-torch" style={{ left: `${x}%`, ['--i' as string]: i }} />)}
      {id === 'village' &&
        LANTERNS.map((i) => <div key={i} className="nf-lantern" style={{ left: `${6 + i * 7.6}%`, animationDelay: `${(i * 0.43) % 4}s` }} />)}
      {id === 'shades' && (
        <>
          <div className="nf-redfog" />
          {EYES.map(([x, y], i) => (
            <div key={i} className="nf-eye" style={{ left: `${x}%`, top: `${y}%`, ['--e' as string]: `${1.2 + i * 0.35}s` }}>
              <i />
              <i />
            </div>
          ))}
        </>
      )}
      {id === 'trickster' && (
        <>
          <div className="nf-card">
            <svg viewBox="0 0 40 40" aria-hidden>
              <path fill="currentColor" d="M20 3l7 17-7 17-7-17z" />
              <circle cx="20" cy="20" r="3.5" fill="#2a1640" />
            </svg>
          </div>
          {SUITS.map((c, i) => (
            <div key={i} className={`nf-suit ${'♥♦'.includes(c) ? 'red' : ''}`} style={{ left: `${4 + i * 9.5}%`, animationDelay: `-${(i * 1.3) % 4}s` }}>
              {c}
            </div>
          ))}
        </>
      )}
      <div className="nf-cap">
        <small>{scene.kicker}</small>
        <h3>
          {scene.who && <span className="nf-cdot" style={{ background: colorOf(scene.who) }} />}
          {scene.title}
        </h3>
        {scene.sub && <p>{scene.sub}</p>}
        {scene.badge && <span className="nf-badge">{scene.badge}</span>}
      </div>
      <span className="nf-skip" aria-hidden>
        Tap to skip
      </span>
    </>
  );
}

