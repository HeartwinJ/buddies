import { useState, type ReactNode } from 'react';
import { Button } from '@mantine/core';
import { IconAlertTriangle, IconCircleCheck } from '@tabler/icons-react';
import type { CloudflareResult, CloudflareTest, ServerInfo } from '../../../../shared/admin.ts';
import { api, errorText } from '../../account.ts';
import { Pane, Waiting, formatAge, formatBytes, useLoad } from './shared.tsx';

/** Above this share of its limit, memory gets a warning. */
const MUCH = 0.85;
/** With less free space than this, the disk does. */
const LITTLE = 1024 ** 3;

export function ServerTab() {
  const { data: s, error, reload } = useLoad<ServerInfo>('/server');
  if (!s)
    return (
      <Pane title="Server">
        <Waiting error={error} retry={() => void reload()} />
      </Pane>
    );
  const { used, limit, total } = s.memory;
  const share = used / (limit ?? total);
  return (
    <Pane title="Server">
      <div className="cards">
        <Card title="Buddies">
          <Row label="Version" value={s.version ?? 'Unknown'} />
          <Row label="Node.js" value={s.node.replace(/^v/, '')} />
          <Row label="Running for" value={formatAge(s.uptimeMs)} />
          <Row label="Started" value={new Date(s.startedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} />
        </Card>
        <Card title="Right now">
          <Row label="Open connections" value={s.connections.toLocaleString()} />
          <Row label="Rooms with people" value={`${s.rooms.live} of ${s.rooms.open}`} />
          <Row label="Rooms saved to disk" value={String(s.rooms.saved)} />
          <Row label="Calls" value={s.calls.count ? `${s.calls.count}, with ${s.calls.people} people` : 'None'} />
        </Card>
        <Card title="Memory">
          <Row label="In use" value={formatBytes(used)} />
          <Row label={limit ? 'Limit' : 'This machine has'} value={formatBytes(limit ?? total)} />
          <div className={`meter ${share > MUCH ? 'much' : ''}`} role="meter" aria-label="Memory in use" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}>
            <i style={{ width: `${Math.min(100, share * 100)}%` }} />
          </div>
          {share > MUCH ? <Warning>Nearly full: {Math.round(share * 100)}% in use.</Warning> : <p className="card-note">{limit ? `${Math.round(share * 100)}% of its limit` : 'The server has no memory limit of its own.'}</p>}
        </Card>
        <Card title="Storage">
          <Row label="Data folder" value={formatBytes(s.disk.data)} />
          <Row label="Accounts and usage" value={formatBytes(s.disk.database)} />
          <Row label="Free on this disk" value={formatBytes(s.disk.free)} />
          {s.disk.free !== null && s.disk.free < LITTLE ? <Warning>The disk is nearly full. Games and accounts can’t be saved without space.</Warning> : <p className="card-note">The data folder has pictures, saved games, accounts and usage.</p>}
        </Card>
        <Calls on={s.cloudflare.calls} turn={s.cloudflare.turn} />
      </div>
    </Pane>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="admin-card" aria-label={title}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}
const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="card-row">
    <span>{label}</span>
    <b>{value}</b>
  </div>
);
const Warning = ({ children }: { children: ReactNode }) => (
  <p className="card-note warning">
    <IconAlertTriangle size={16} aria-hidden />
    <span>{children}</span>
  </p>
);

const RESULTS: Record<CloudflareResult, string> = {
  ok: 'It works: Cloudflare accepted the keys for calls',
  refused: 'Cloudflare didn’t accept the keys. Check the app’s ID and secret in the server’s settings.',
  timeout: 'Cloudflare didn’t answer in time. Try again in a moment.',
  unreachable: 'The server couldn’t reach Cloudflare. Check its internet connection.',
  failed: 'Cloudflare answered with an error. Try again in a moment.',
};

function Calls({ on, turn }: { on: boolean; turn: boolean }) {
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const test = async () => {
    setBusy(true);
    const r = await api<CloudflareTest>('POST', '/admin/server/test');
    setBusy(false);
    if (!r.ok) return setResult({ ok: false, text: errorText(r) });
    const ok = r.data.result === 'ok';
    setResult({ ok, text: ok ? `${RESULTS.ok} (${r.data.ms} ms).` : RESULTS[r.data.result] });
  };
  return (
    <Card title="Voice and video calls">
      <Row label="Cloudflare’s keys for calls" value={on ? 'Set' : 'Not set'} />
      <Row label="TURN, for strict networks" value={turn ? 'Set' : 'Not set'} />
      {on ? (
        <>
          <Button size="xs" variant="default" loading={busy} onClick={() => void test()}>
            Test connection
          </Button>
          <div role="status">
            {result &&
              (result.ok ? (
                <p className="card-note good">
                  <IconCircleCheck size={16} aria-hidden />
                  <span>{result.text}</span>
                </p>
              ) : (
                <Warning>{result.text}</Warning>
              ))}
          </div>
          {!result && <p className="card-note">Sends one small request to Cloudflare. TURN isn’t part of it.</p>}
        </>
      ) : (
        <p className="card-note">Calls are off. The README says how to turn them on.</p>
      )}
    </Card>
  );
}
