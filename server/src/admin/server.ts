import { readFileSync } from 'node:fs';
import { readdir, stat, statfs } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { CloudflareTest, ServerInfo } from '../../../shared/admin.ts';
import { Sfu, SfuError } from '../calls/sfu.ts';

/** The admin page's Server section. It never says what a key or an address is, nor repeats an error. */

type Env = Record<string, string | undefined>;

/** Asked on every start of the server only. */
export function readVersion(file = path.resolve('package.json')): string | null {
  try {
    const { version } = JSON.parse(readFileSync(file, 'utf8'));
    return typeof version === 'string' ? version : null;
  } catch {
    return null;
  }
}

/** A container's memory limit. Without one, Node says 0, or a number bigger than the machine. */
export function memoryLimit(constrained = process.constrainedMemory(), total = os.totalmem()): number | null {
  return constrained > 0 && constrained < total ? constrained : null;
}

/** The size of everything in the data folder, and of the database in it. */
async function folderSize(dir: string): Promise<{ data: number | null; database: number | null }> {
  try {
    const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile());
    let data = 0;
    let database = 0;
    // One after the other: this has all the time in the world, and games don't.
    for (const f of files) {
      // Gone since, perhaps.
      const size = await stat(path.join(f.parentPath, f.name)).then((s) => s.size, () => 0);
      data += size;
      // With its -wal and -shm.
      if (f.parentPath === dir && f.name.startsWith('accounts.db')) database += size;
    }
    return { data, database };
  } catch {
    return { data: null, database: null };
  }
}

const DISK_MS = 60_000;

/** Disk numbers, found out at most once a minute. */
export class Disk {
  private found: { at: number; sizes: Promise<ServerInfo['disk']> } | null = null;
  constructor(
    private readonly dir: string,
    private readonly now: () => number = () => performance.now(),
  ) {}

  sizes(): Promise<ServerInfo['disk']> {
    if (!this.found || this.now() - this.found.at >= DISK_MS) this.found = { at: this.now(), sizes: this.measure() };
    return this.found.sizes;
  }

  private async measure(): Promise<ServerInfo['disk']> {
    const free = await statfs(this.dir).then((s) => s.bavail * s.bsize, () => null);
    return { ...(await folderSize(this.dir)), free };
  }
}

/** Whether Cloudflare's keys are set, and a way to try them. `on`: whether the server has calls. */
export class Cloudflare {
  readonly configured: { calls: boolean; turn: boolean };
  private readonly sfu: Pick<Sfu, 'newSession'> | null;
  private testing: Promise<CloudflareTest> | null = null;

  constructor(env: Env, on: boolean, sfu?: Pick<Sfu, 'newSession'>) {
    const get = (name: string) => env[name]?.trim() ?? '';
    this.configured = { calls: on, turn: on && !!get('CF_TURN_KEY_ID') && !!get('CF_TURN_API_TOKEN') };
    this.sfu = on ? (sfu ?? new Sfu({ appId: get('CF_SFU_APP_ID'), appSecret: get('CF_SFU_APP_SECRET') })) : null;
  }

  /**
   * One small request, which only works with the right keys: a session that nobody connects to. It carries no sound and
   * costs nothing. Null when calls are off. Asking twice at a time is asking once.
   */
  test(): Promise<CloudflareTest> | null {
    if (!this.sfu) return null;
    this.testing ??= this.ask(this.sfu).finally(() => (this.testing = null));
    return this.testing;
  }

  private async ask(sfu: Pick<Sfu, 'newSession'>): Promise<CloudflareTest> {
    const start = performance.now();
    const result = await sfu.newSession().then(
      () => 'ok' as const,
      (err) => {
        const { code, status } = err instanceof SfuError ? err : new SfuError('failed');
        if (status === 401 || status === 403 || status === 404) return 'refused';
        return code === 'timeout' || code === 'unreachable' ? code : 'failed';
      },
    );
    return { result, ms: Math.round(performance.now() - start) };
  }
}
