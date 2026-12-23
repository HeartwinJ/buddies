import path from 'node:path';
import type { Server } from 'socket.io';
import { Accounts } from './accounts.ts';
import { accountsConfig } from './config.ts';
import { openDatabase } from './db.ts';

/**
 * Accounts as the environment asks for them, or null when they're off. Throws an Error whose message is meant for
 * whoever runs the server.
 */
export function startAccounts(env: Record<string, string | undefined>, dataDir: string, io: Server): Accounts | null {
  const config = accountsConfig(env, dataDir);
  if (!config) return null;
  const file = path.join(dataDir, 'accounts.db');
  try {
    return new Accounts(openDatabase(file), io, config);
  } catch (err) {
    throw new Error(`Can’t use the accounts database (${file}): ${(err as Error).message}. Until that’s fixed you can clear ADMIN_PASSWORD: everyone can then keep playing as a guest, and the file is left alone.`);
  }
}
