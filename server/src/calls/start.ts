import type { Server } from 'socket.io';
import type { Accounts } from '../accounts/accounts.ts';
import { Calls } from './calls.ts';
import { callsConfig } from './config.ts';
import { IceServers } from './ice.ts';
import { Sfu } from './sfu.ts';

/** Calls as the environment asks for them, or null when they're off. */
export function startCalls(env: Record<string, string | undefined>, io: Server, accounts: Accounts | null): Calls | null {
  const config = callsConfig(env, !!accounts);
  if (!config || !accounts) return null;
  return new Calls({ io, sfu: new Sfu(config), ice: new IceServers(config.turn), hasAccount: (socket) => !!accounts.accountOf(socket), accountId: (socket) => accounts.accountOf(socket)?.id ?? null });
}
