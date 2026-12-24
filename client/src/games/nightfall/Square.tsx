/**
 * Hollowmere's square: the players sit in a circle around the campfire. Tokens show who's ready, who has voted,
 * how the fallen fell and any role you're entitled to see; when it's your move you pick by tapping a token.
 */
import type { ReactNode } from 'react';
import { VoiceMark } from '../../components/call/VoiceMark.tsx';

export type TagKind = 'ready' | 'sel' | 'ban' | 'dead' | 'note' | 'bad' | 'good' | 'win';

export interface Token {
  id: string;
  name: string;
  color: string;
  alive: boolean;
  me: boolean;
  /** Small role icon on the avatar (a role you may know). */
  badge?: string;
  /** Shown in place of the initial (e.g. a fallen player's revealed role). */
  face?: string;
  /** short: what crowded circles (9+ players) show instead of text. */
  tag?: { text: string; kind: TagKind; short?: string };
  /** Lantern lit above them (has voted). */
  lamp?: boolean;
  selected?: boolean;
  /** Can be tapped now. */
  pickable?: boolean;
  /** Shown but can't be picked (e.g. the Warden's last shield). */
  blocked?: boolean;
  label: string;
}

export interface Line {
  from: string;
  /** A player id, or null for the centre (spare everyone). */
  to: string | null;
  color: string;
}

interface Props {
  title: string;
  tokens: Token[];
  /** Whose seat is at the bottom of the circle. */
  bottom?: string;
  onPick?: (id: string) => void;
  center?: ReactNode;
  lines?: Line[];
  hint?: ReactNode;
}

/**
 * Percent position of seat i of n (the centre of that player's avatar), seat 0 at the bottom.
 * The circle sits a little above the middle so the bottom seat's name and tag fit inside the ring.
 */
export const RING = { cx: 50, cy: 46.5, r: 37 };
export function seat(i: number, n: number): [number, number] {
  const a = Math.PI / 2 + (i * 2 * Math.PI) / n;
  return [RING.cx + RING.r * Math.cos(a), RING.cy + RING.r * Math.sin(a)];
}
/** Avatar radius in percent of the ring, per size class (matches --av in nightfall.css). */
const AV_R = { m: 6.5, s: 5.5, xs: 4.75 };

export function Square({ title, tokens, bottom, onPick, center, lines, hint }: Props) {
  const start = Math.max(0, tokens.findIndex((t) => t.id === bottom));
  const ordered = [...tokens.slice(start), ...tokens.slice(0, start)];
  const n = ordered.length;
  const pos = new Map(ordered.map((t, i) => [t.id, seat(i, n)]));
  const size = n <= 8 ? 'm' : n <= 10 ? 's' : 'xs';

  return (
    <section className="nf-square card" aria-label={title}>
      <div className="nf-square-head">
        <h3 className="nf-label">{title}</h3>
        {hint}
      </div>
      <div className={`nf-ring size-${size}`}>
        <div className="nf-ground" aria-hidden />
        {lines && lines.length > 0 && (
          <svg className="nf-lines" viewBox="0 0 100 100" aria-hidden>
            {lines.map((l, k) => {
              const [x1, y1] = pos.get(l.from) ?? [50, 50];
              const [x2, y2] = l.to ? (pos.get(l.to) ?? [RING.cx, RING.cy]) : [RING.cx, RING.cy];
              const dx = x2 - x1;
              const dy = y2 - y1;
              const len = Math.hypot(dx, dy) || 1;
              const s = (AV_R[size] + 1.5) / len;
              const e = (l.to ? AV_R[size] + 2.5 : 7) / len;
              const ax = x1 + dx * s;
              const ay = y1 + dy * s;
              const bx = x2 - dx * e;
              const by = y2 - dy * e;
              // Bow each arrow slightly towards the centre so crossing votes stay readable.
              const mx = (ax + bx) / 2 + (RING.cx - (ax + bx) / 2) * 0.25;
              const my = (ay + by) / 2 + (RING.cy - (ay + by) / 2) * 0.25;
              const d = `${(0.3 + k * 0.25).toFixed(2)}s`;
              return (
                <g key={`${l.from}-${k}`} style={{ ['--d' as string]: d, ['--l' as string]: (len * 1.2).toFixed(0) }}>
                  <path d={`M${ax.toFixed(1)} ${ay.toFixed(1)} Q${mx.toFixed(1)} ${my.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`} stroke={l.color} />
                  <circle cx={bx.toFixed(1)} cy={by.toFixed(1)} r={1.4} fill={l.color} />
                </g>
              );
            })}
          </svg>
        )}
        <div className="nf-center">{center}</div>
        {ordered.map((t) => {
          const [x, y] = pos.get(t.id)!;
          const cls = [
            'nf-tok',
            t.alive ? '' : 'dead',
            t.me ? 'me' : '',
            t.selected ? 'sel' : '',
            t.pickable ? 'pickable' : '',
            t.blocked ? 'blocked' : '',
            t.tag ? `tag-${t.tag.kind}` : '',
          ]
            .filter(Boolean)
            .join(' ');
          const body = (
            <>
              <span className="nf-av">
                {t.face ?? t.name.slice(0, 1).toUpperCase()}
                {t.badge && <span className="nf-av-badge">{t.badge}</span>}
                {t.lamp && <Lamp />}
                <VoiceMark id={t.id} />
              </span>
              <span className="nf-nm">
                {t.name}
                {t.me && <i> (you)</i>}
              </span>
              {t.tag && (
                <span className="nf-tag">
                  {t.tag.short ? (
                    <>
                      <span className="full">{t.tag.text}</span>
                      <span className="short">{t.tag.short}</span>
                    </>
                  ) : (
                    t.tag.text
                  )}
                </span>
              )}
            </>
          );
          const style = { left: `${x}%`, top: `${y}%`, ['--pc' as string]: t.color };
          return t.pickable || t.blocked ? (
            <button
              key={t.id}
              type="button"
              className={cls}
              style={style}
              aria-label={t.label}
              aria-pressed={t.selected}
              disabled={t.blocked}
              onClick={() => onPick?.(t.id)}
            >
              {body}
            </button>
          ) : (
            <div key={t.id} className={cls} style={style} aria-label={t.label} role="img">
              {body}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function Lamp({ off }: { off?: boolean }) {
  return (
    <svg className={`nf-lamp${off ? ' off' : ''}`} viewBox="0 0 12 16" aria-hidden>
      <path d="M4 0h4v2.5H4z" fill="#8a6a3a" />
      <rect x="1.5" y="2.5" width="9" height="10.5" rx="2.5" fill="#ffc46b" />
      <rect x="4" y="5" width="4" height="6" rx="1.5" fill="#fff3c4" />
      <rect x="3" y="13" width="6" height="2.5" rx="1" fill="#8a6a3a" />
    </svg>
  );
}

export function Campfire() {
  return (
    <div className="nf-fire" aria-hidden>
      <svg viewBox="0 0 40 40">
        <path d="M8 34l24-6M8 28l24 6" stroke="#5a3a24" strokeWidth="3.5" strokeLinecap="round" />
        <path d="M20 4c2 6 9 9 9 17a9 9 0 0 1-18 0c0-5 3-7 4-11 1 3 2 4 3 4 0-4 1-7 2-10z" fill="#ff8a3a" />
        <path d="M20 14c1 4 5 6 5 10a5 5 0 0 1-10 0c0-3 2-4 3-7 .5 2 1 2.5 2 2.5 0-2 0-3.5 0-5.5z" fill="#ffd27a" />
      </svg>
    </div>
  );
}
