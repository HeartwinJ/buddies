import { useState, type CSSProperties, type KeyboardEvent } from 'react';
import type { UsageDay } from '../../../../shared/admin.ts';
import { formatDuration, plural } from './shared.tsx';

/*
 * The Usage section's charts, drawn with plain elements. Each has its numbers in a table for screen readers; the
 * drawing itself is one image to them.
 */

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export interface Bar {
  label: string;
  /** For under the bar; only some are shown. */
  short: string;
  roomMs: number;
  gameMs: number;
  callMs: number;
}

const date = (day: string, opts: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { timeZone: 'UTC', ...opts });
const MONTH_DAY = { month: 'short', day: 'numeric' } as const;

/** Bars for the days, or for weeks (from Monday) or months when there are too many to tell apart. */
export function barsOf(days: UsageDay[]): { unit: 'day' | 'week' | 'month'; bars: Bar[] } {
  const unit = days.length <= 62 ? 'day' : days.length <= 400 ? 'week' : 'month';
  const startOf = ({ day }: UsageDay) => {
    if (unit === 'month') return `${day.slice(0, 7)}-01`;
    const at = Date.parse(day);
    return new Date(at - ((new Date(at).getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
  };
  const bars = new Map<string, Bar>();
  for (const d of days) {
    const key = unit === 'day' ? d.day : startOf(d);
    let b = bars.get(key);
    if (!b) {
      const year = { year: 'numeric' } as const;
      const label = unit === 'day' ? date(key, { weekday: 'short', ...MONTH_DAY }) : unit === 'week' ? `Week of ${date(key, { ...MONTH_DAY, ...year })}` : date(key, { month: 'long', ...year });
      const short = unit === 'month' ? date(key, { month: 'short', year: '2-digit' }) : days.length <= 7 ? date(key, { weekday: 'short' }) : date(key, MONTH_DAY);
      bars.set(key, (b = { label, short, roomMs: 0, gameMs: 0, callMs: 0 }));
    }
    b.roomMs += d.roomMs;
    b.gameMs += d.gameMs;
    b.callMs += d.callMs;
  }
  return { unit, bars: [...bars.values()] };
}

const STEPS = [MIN, 5 * MIN, 15 * MIN, 30 * MIN, HOUR, 2 * HOUR, 5 * HOUR];
/** Round values for the lines behind the bars, up to one at or above the highest bar. */
export function ticksFor(max: number): number[] {
  let step = STEPS.find((s) => s * 4 >= max);
  if (!step) {
    const size = 10 ** Math.floor(Math.log10(max / 4 / HOUR));
    step = [1, 2, 5, 10].map((m) => m * size * HOUR).find((s) => s * 4 >= max)!;
  }
  return Array.from({ length: Math.max(1, Math.ceil(max / step)) + 1 }, (_, i) => i * step);
}

const highest = <T,>(items: T[], value: (t: T) => number) => items.reduce<T | null>((best, x) => (value(x) > (best ? value(best) : 0) ? x : best), null);

/** Time in rooms, a bar for each day. Point at one, tap it, or use the arrow keys, for its numbers. */
export function UsageBars({ days }: { days: UsageDay[] }) {
  const [active, setActive] = useState<number | null>(null);
  const { unit, bars } = barsOf(days);
  const ticks = ticksFor(Math.max(...bars.map((b) => b.roomMs)));
  const top = ticks[ticks.length - 1];
  const every = Math.ceil(bars.length / 7);
  const best = highest(bars, (b) => b.roomMs);
  const shown = active === null ? undefined : bars[active];
  const title = `Time in rooms per ${unit}`;
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    setActive(Math.min(bars.length - 1, Math.max(0, active === null ? (step > 0 ? 0 : bars.length - 1) : active + step)));
  };
  return (
    <figure className="chart">
      <figcaption className="chart-head">
        <h3>{title}</h3>
        <span className="chart-readout">
          {shown ? (
            <>
              {shown.label}: <b>{formatDuration(shown.roomMs)}</b>, {formatDuration(shown.gameMs)} in games, {formatDuration(shown.callMs)} in calls
            </>
          ) : (
            best && (
              <>
                Most: <b>{formatDuration(best.roomMs)}</b>, {best.label}
              </>
            )
          )}
        </span>
      </figcaption>
      <div className="chart-area" aria-hidden>
        {ticks.map((t) => (
          <span key={t} className="chart-tick" style={{ bottom: `${(t / top) * 100}%` }}>
            {t ? formatDuration(t) : '0'}
          </span>
        ))}
      </div>
      <div className="chart-plot" role="img" aria-label={`${title}, ${plural(bars.length, unit)}`} tabIndex={0} onKeyDown={onKeyDown} onBlur={() => setActive(null)} onPointerLeave={() => setActive(null)}>
        {ticks.map((t) => (
          <i key={t} className="chart-line" style={{ bottom: `${(t / top) * 100}%` }} />
        ))}
        {bars.map((b, i) => (
          <span key={b.label} className={`chart-col ${i === active ? 'active' : ''}`} onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)}>
            {b.roomMs > 0 && <i style={{ height: `${(b.roomMs / top) * 100}%` }} />}
            {i % every === 0 && <em className={bars.length > 7 && (i / every) % 2 ? 'spare' : undefined}>{b.short}</em>}
          </span>
        ))}
      </div>
      <div className="admin-sr">
        <table>
          <caption>{title}</caption>
          <thead>
            <tr>
              {['When', 'In rooms', 'In games', 'In calls'].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bars.map((b) => (
              <tr key={b.label}>
                <th scope="row">{b.label}</th>
                <td>{formatDuration(b.roomMs)}</td>
                <td>{formatDuration(b.gameMs)}</td>
                <td>{formatDuration(b.callMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const clock = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** When people are around: weekdays by hours. A busier hour has a bigger and brighter mark. */
export function BusyHours({ hours, zone }: { hours: number[][]; zone: string }) {
  const [active, setActive] = useState<[number, number] | null>(null);
  const cells = hours.flatMap((row, d) => row.map((ms, h) => ({ d, h, ms })));
  const best = highest(cells, (c) => c.ms);
  const shown = active && { d: active[0], h: active[1], ms: hours[active[0]][active[1]] };
  const cell = shown ?? best;
  return (
    <figure className="chart">
      <figcaption className="chart-head">
        <h3>Busy hours</h3>
        <span className="chart-readout">
          {cell ? (
            <>
              {shown ? '' : 'Busiest: '}
              {WEEKDAYS[cell.d]} {clock(cell.h)}, <b>{formatDuration(cell.ms)}</b>
            </>
          ) : null}
        </span>
      </figcaption>
      <div className="heat" role="img" aria-label="Busy hours, by weekday and hour" onPointerLeave={() => setActive(null)}>
        {hours.map((row, d) => [
          <span key={d} className="heat-label">
            {WEEKDAYS[d]}
          </span>,
          ...row.map((ms, h) => (
            <span key={`${d} ${h}`} className="heat-cell" onPointerEnter={() => setActive([d, h])} onPointerDown={() => setActive([d, h])}>
              {ms > 0 && <i style={{ '--v': ms / best!.ms } as CSSProperties} />}
            </span>
          )),
        ])}
        <span />
        {Array.from({ length: 8 }, (_, i) => (
          <span key={i} className="heat-hour">
            {i * 3}
          </span>
        ))}
      </div>
      <p className="chart-note">Time zone: {zone.replaceAll('_', ' ')}</p>
      <div className="admin-sr">
        <table>
          <caption>Time in rooms by weekday and hour</caption>
          <thead>
            <tr>
              <th>Hour</th>
              {WEEKDAYS.map((d) => (
                <th key={d}>{d}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {hours[0].map((_, h) => (
              <tr key={h}>
                <th scope="row">{clock(h)}</th>
                {hours.map((row, d) => (
                  <td key={d}>{formatDuration(row[h])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}
