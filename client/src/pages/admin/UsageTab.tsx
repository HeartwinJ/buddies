import { useState } from 'react';
import { SegmentedControl } from '@mantine/core';
import { USAGE_RANGES, type UsageDetail, type UsageGame, type UsageOverview, type UsageRange, type UsageTotals } from '../../../../shared/admin.ts';
import { GAME_BY_ID } from '../../../../shared/games/registry.ts';
import { BusyHours, UsageBars } from './charts.tsx';
import { Pane, Waiting, formatDuration, plural, useLoad, useOpened, useSome } from './shared.tsx';

const POLL_MS = 60_000;
const RANGES: Record<UsageRange, { label: string; before: string }> = {
  '7d': { label: '7 days', before: 'the 7 days before' },
  '30d': { label: '30 days', before: 'the 30 days before' },
  all: { label: 'All time', before: '' },
};

/** "+12%", or null if there's nothing to compare with. */
export function formatChange(now: number, before: number): string | null {
  if (!before) return null;
  const percent = Math.round((now / before - 1) * 100);
  return percent ? `${percent > 0 ? '+' : '−'}${Math.abs(percent).toLocaleString()}%` : 'Same';
}

const summary = (t: UsageTotals) => [t.started ? plural(t.started, 'game') : 'No games', t.callMs ? `${formatDuration(t.callMs)} in calls` : ''].filter(Boolean).join(' · ');

export function UsageTab() {
  const [range, setRange] = useState<UsageRange>('7d');
  const [opened, open] = useOpened();
  const query = `?range=${range}&zone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`;
  const { data, error, reload } = useLoad<UsageOverview>(`/usage${query}`, POLL_MS);
  const [people, more] = useSome(data?.people ?? []);
  // The one with most time fills the line under their name.
  const most = Math.max(1, data?.people[0]?.roomMs ?? 0);
  const ranges = (
    <SegmentedControl size="xs" value={range} onChange={(v) => setRange(v as UsageRange)} data={USAGE_RANGES.map((value) => ({ value, label: RANGES[value].label }))} aria-label="Time range" />
  );
  return (
    <div className={`admin-split even usage ${opened ? 'opened' : ''}`}>
      <Pane title="People" count={data?.people.length} className="split-list">
        {!data ? (
          <Waiting error={error} retry={() => void reload()} />
        ) : (
          <>
            <ul className="admin-list pick" aria-label="People">
              <li>
                <button type="button" onClick={() => open(null)} aria-current={!opened || undefined}>
                  <span className="admin-main">
                    <span className="admin-name">Everyone</span>
                    <span className="admin-meta">{summary(data.totals)}</span>
                  </span>
                  <span className="usage-time">{formatDuration(data.totals.roomMs)}</span>
                </button>
              </li>
              {people.map((p) => (
                <li key={p.id}>
                  <button type="button" onClick={() => open(p.id)} aria-current={opened === p.id || undefined}>
                    <span className="admin-main">
                      <span className="admin-name">
                        <span className="ellipsis">{p.username}</span>
                      </span>
                      <span className="admin-meta">{summary(p)}</span>
                      <span className="usage-bar" aria-hidden>
                        <i style={{ width: `${(p.roomMs / most) * 100}%` }} />
                      </span>
                    </span>
                    <span className="usage-time">{formatDuration(p.roomMs)}</span>
                  </button>
                </li>
              ))}
              {data.guests.roomMs > 0 && (
                <li className="usage-guests">
                  <span className="admin-main">
                    <span className="admin-name">Guests, all together</span>
                    <span className="admin-meta">{data.guests.callMs ? `${formatDuration(data.guests.callMs)} in calls` : 'Nobody without an account is told apart'}</span>
                  </span>
                  <span className="usage-time">{formatDuration(data.guests.roomMs)}</span>
                </li>
              )}
            </ul>
            {more}
            {!people.length && <p className="admin-empty">Nobody with an account was in a room in this time.</p>}
            <p className="admin-footnote">
              Time in rooms counts while the room is open in a browser. {data.keepDays ? `Kept for ${plural(data.keepDays, 'day')}.` : 'Kept without an age limit.'}
            </p>
          </>
        )}
      </Pane>
      {opened ? (
        <Person key={opened} id={opened} name={data?.people.find((p) => p.id === opened)?.username} query={query} range={range} ranges={ranges} onBack={() => open(null)} />
      ) : (
        <Pane title="Everyone" className="split-detail" actions={ranges}>
          {!data ? (
            <Waiting error={error} retry={() => void reload()} />
          ) : (
            <Report data={data} range={range}>
              <BusyHours hours={data.hours} zone={data.zone} />
            </Report>
          )}
        </Pane>
      )}
    </div>
  );
}

function Person({ id, name, query, range, ranges, onBack }: { id: string; name?: string; query: string; range: UsageRange; ranges: React.ReactNode; onBack: () => void }) {
  const { data, error, gone, reload } = useLoad<UsageDetail>(`/usage/${encodeURIComponent(id)}${query}`, POLL_MS);
  // The list may not have them in the range just picked.
  const [known, setKnown] = useState(name);
  const latest = data?.username ?? name;
  if (latest && latest !== known) setKnown(latest);
  return (
    <Pane title={gone ? 'Deleted account' : (known ?? 'Someone')} className="split-detail" actions={ranges} onBack={onBack}>
      {gone ? <p className="admin-empty">This account has been deleted.</p> : !data ? <Waiting error={error} retry={() => void reload()} /> : <Report data={data} range={range} />}
    </Pane>
  );
}

function Report({ data, range, children }: { data: UsageOverview | UsageDetail; range: UsageRange; children?: React.ReactNode }) {
  const { totals, previous } = data;
  if (!totals.roomMs && !totals.started) return <p className="admin-empty">{range === 'all' ? 'Nothing has been counted yet.' : `Nothing in the last ${RANGES[range].label}.`}</p>;
  const stat = (label: string, value: string, key: keyof UsageTotals) => {
    const change = previous && formatChange(totals[key], previous[key]);
    return (
      <div>
        <dt>{label}</dt>
        <dd>{value}</dd>
        {previous && <dd className="stat-change">{change ?? 'Nothing before'}</dd>}
      </div>
    );
  };
  return (
    <div className="usage-report">
      <dl className="stats">
        {stat('Time in rooms', formatDuration(totals.roomMs), 'roomMs')}
        {stat('Time in games', formatDuration(totals.gameMs), 'gameMs')}
        {stat('Time in calls', formatDuration(totals.callMs), 'callMs')}
        {stat('Games started', totals.started.toLocaleString(), 'started')}
        {stat('Games finished', totals.finished.toLocaleString(), 'finished')}
      </dl>
      {previous && <p className="chart-note">Compared with {RANGES[range].before}, up to this time of day.</p>}
      <UsageBars days={data.days} />
      <div className="usage-pair">
        {children}
        <TopGames games={data.games} />
      </div>
    </div>
  );
}

function TopGames({ games }: { games: UsageGame[] }) {
  return (
    <section className="chart">
      <div className="chart-head">
        <h3>Most played</h3>
      </div>
      {games.length ? (
        <ol className="top-games" aria-label="Most played games">
          {games.map((g) => (
            <li key={g.id}>
              <span aria-hidden>{GAME_BY_ID[g.id]?.meta.icon}</span>
              <span className="ellipsis">{GAME_BY_ID[g.id]?.meta.name ?? 'A game that’s gone'}</span>
              <span className="top-time">{formatDuration(g.ms)}</span>
              <b>{g.started.toLocaleString()}×</b>
            </li>
          ))}
        </ol>
      ) : (
        <p className="admin-empty">No games.</p>
      )}
    </section>
  );
}
