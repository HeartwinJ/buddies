import { chmodSync, closeSync, mkdirSync, openSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Accounts live in SQLite (built-in node:sqlite, so no extra dependency). Schema changes go in MIGRATIONS: each entry
 * runs once, in order, in its own transaction, and PRAGMA user_version records how many have been applied. Never edit
 * an entry that has shipped; add a new one.
 */
const MIGRATIONS = [
  // 1: accounts, invite and reset links (only hashes of their tokens), signed-out sessions, and the activity log
  `CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    passwordHash TEXT NOT NULL,
    owner INTEGER NOT NULL DEFAULT 0,
    disabled INTEGER NOT NULL DEFAULT 0,
    sessionEpoch INTEGER NOT NULL DEFAULT 0,
    createdAt INTEGER NOT NULL,
    lastSeenAt INTEGER
  );
  CREATE TABLE invites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    tokenHash TEXT NOT NULL UNIQUE,
    note TEXT,
    createdAt INTEGER NOT NULL,
    expiresAt INTEGER NOT NULL,
    usedAt INTEGER,
    usedBy TEXT
  );
  CREATE TABLE password_resets (
    tokenHash TEXT PRIMARY KEY,
    userId TEXT NOT NULL,
    expiresAt INTEGER NOT NULL,
    usedAt INTEGER
  );
  CREATE INDEX password_resets_userId ON password_resets (userId);
  CREATE TABLE ended_sessions (
    sid TEXT PRIMARY KEY,
    expiresAt INTEGER NOT NULL
  );
  CREATE TABLE activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    kind TEXT NOT NULL,
    actorId TEXT,
    targetId TEXT,
    ip TEXT,
    detail TEXT
  );
  CREATE INDEX activity_at ON activity (at);
  CREATE INDEX activity_kind ON activity (kind, id);`,
  // 2: usage, added up per quarter of an hour (`slot`, counted from 1970). userId '' is everyone without an account.
  // usage_plays counts each game once, however many people play it. See usage/store.ts.
  `CREATE TABLE usage_time (
    slot INTEGER NOT NULL,
    userId TEXT NOT NULL,
    roomMs INTEGER NOT NULL,
    callMs INTEGER NOT NULL,
    PRIMARY KEY (slot, userId)
  ) WITHOUT ROWID;
  CREATE INDEX usage_time_userId ON usage_time (userId);
  CREATE TABLE usage_games (
    slot INTEGER NOT NULL,
    userId TEXT NOT NULL,
    gameId TEXT NOT NULL,
    playMs INTEGER NOT NULL,
    started INTEGER NOT NULL,
    finished INTEGER NOT NULL,
    PRIMARY KEY (slot, userId, gameId)
  ) WITHOUT ROWID;
  CREATE INDEX usage_games_userId ON usage_games (userId);
  CREATE TABLE usage_plays (
    slot INTEGER NOT NULL,
    gameId TEXT NOT NULL,
    started INTEGER NOT NULL,
    finished INTEGER NOT NULL,
    PRIMARY KEY (slot, gameId)
  ) WITHOUT ROWID;`,
  // 3: what the owner can change on the admin page
  `CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) WITHOUT ROWID;`,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

/** Run `fn` in a transaction: all of it happens, or (if it throws) none of it. */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    // Some errors (a full disk) have already rolled back.
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}

export function migrate(db: DatabaseSync, migrations: readonly string[] = MIGRATIONS) {
  let version = Number(db.prepare('PRAGMA user_version').get()!.user_version);
  if (version > migrations.length) throw new Error('it was made by a newer version of Buddies, so update Buddies');
  for (; version < migrations.length; version++) {
    transaction(db, () => {
      db.exec(migrations[version]);
      // PRAGMA can't take bound parameters; this is always an integer we computed.
      db.exec(`PRAGMA user_version = ${version + 1}`);
    });
  }
}

/** Open (creating if needed) the database. Pass ':memory:' in tests. */
export function openDatabase(file: string): DatabaseSync {
  if (file !== ':memory:') {
    mkdirSync(path.dirname(file), { recursive: true });
    // It holds password hashes: readable by the server's user only. SQLite gives its -wal and -shm files the same mode.
    closeSync(openSync(file, 'a', 0o600));
    chmodSync(file, 0o600);
  }
  const db = new DatabaseSync(file);
  try {
    // Starting up can wait for a lock (an older container still shutting down). After that, waiting would hold up
    // everyone's games, because SQLite here runs on the main thread; and nothing else normally uses the file.
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL');
    migrate(db);
    db.exec('PRAGMA busy_timeout = 50');
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}
