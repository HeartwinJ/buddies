import express, { type Request, type Response } from 'express';
import { INVITE_DAYS, isValidPassword, type AccountInfo, type AdminSettings, type AdminUser, type SessionInfo } from '../../../shared/accounts.ts';
import type { Accounts } from './accounts.ts';
import { publicUser } from './accounts.ts';
import { isActivityKind, listActivity } from './activity.ts';
import { RateLimiter, limitKey } from './limits.ts';
import { fromOurPages } from './origin.ts';
import { hashPassword, verifyPassword } from './passwords.ts';
import { SESSION_COOKIE, SESSION_MS, type Session } from './session.ts';
import {
  cleanNote,
  cleanUsername,
  createInvite,
  createReset,
  deleteUser,
  endAllSessions,
  inviteState,
  listInvites,
  listUsers,
  redeemInvite,
  redeemReset,
  renameUser,
  resetState,
  revokeInvite,
  setDisabled,
  setPassword,
  setSignUps,
  signUp,
  signUpsOpen,
  userById,
  userByName,
  type User,
} from './users.ts';

const DAY = 24 * 60 * 60_000;
const ACTIVITY_PAGE = 50;

/** Every refusal is `{ error: <code> }`; the client has the wording. */
const refuse = (res: Response, status: number, error: string) => void res.status(status).json({ error });
const ipOf = (req: Request) => req.ip ?? 'unknown';

/**
 * Everything about accounts under /api. Without accounts, /api/session says so and the rest doesn't exist.
 *
 *   GET  /session                       who am I (works for guests)
 *   POST /login {username, password}    POST /logout
 *   POST /signup {username, password}    only while the owner has sign-up open
 *   POST /account/ticket                a one-time code to sign the page's live socket in with
 *   GET  /account                       POST /account/password {current, next}    POST /account/sign-out-others
 *   POST /invites/check {token}         POST /invites/accept {token, username, password}
 *   POST /resets/check {token}          POST /resets/use {token, password}
 *   /admin/...                          the owner only, see adminRoutes
 *
 * `sections` are more routes for the admin page (admin/routes.ts), behind the same checks.
 *
 * Link tokens are only ever in a request's body (and, in the link, after the #), so proxies don't log them.
 */
export function accountRoutes(accounts: Accounts | null, sections?: express.Router): express.Router {
  const api = express.Router();
  api.use(['/session', '/login', '/logout', '/signup', '/account', '/invites', '/resets', '/admin'], (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!accounts && req.baseUrl !== '/api/session') return refuse(res, 404, 'accounts_off');
    if (req.method !== 'GET' && req.method !== 'HEAD' && !fromOurPages(req.headers)) return refuse(res, 403, 'cross_site');
    next();
  });
  if (!accounts) {
    api.get('/session', (_req, res) => void res.json({ accounts: false, signUps: false, user: null } satisfies SessionInfo));
    return api;
  }
  const { db, now } = accounts;
  api.use(['/login', '/signup', '/account', '/invites', '/resets', '/admin'], express.json({ limit: '10kb' }));

  const signIns = new RateLimiter(10);
  /** Successful ones too, by account: each is logged, and holds up others with its hashing. */
  const goodSignIns = new RateLimiter(30);
  const passwordChanges = new RateLimiter(10);
  const signOutOthers = new RateLimiter(10);
  /** Unknown invite and reset links. */
  const links = new RateLimiter(20);
  /** Passwords sent along with a good link. Friends joining from one house share an address. */
  const linkUses = new RateLimiter(20);
  /** Accounts made without an invite. */
  const signUps = new RateLimiter(10, 60 * 60_000);
  setInterval(() => [signIns, goodSignIns, passwordChanges, signOutOthers, links, linkUses, signUps].forEach((l) => l.prune(now())), 10 * 60_000).unref();

  const tooMany = (res: Response, wait: number) => {
    res.set('Retry-After', String(wait)).status(429).json({ error: 'rate_limited', retryAfter: wait });
  };

  const cookieOptions = (req: Request) =>
    ({
      httpOnly: true,
      sameSite: 'lax',
      // Browsers send Origin with every POST, so this still holds if TRUST_PROXY hasn't been set up.
      secure: req.secure || !!req.headers.origin?.startsWith('https:'),
      path: '/',
    }) as const;

  /** Sign this browser in to an account, ending the session it had. */
  const signIn = (req: Request, res: Response, user: User): Session => {
    const before = accounts.fromCookies(req.headers.cookie);
    const { session, cookie } = accounts.startSession(user);
    if (before) {
      // Carried over, so a tab in a game doesn't turn into a guest in between.
      if (before.user.id === user.id) accounts.renew(before.session, session);
      accounts.endSession(before.session);
    }
    // Last, so that a request that failed hasn't signed anyone in.
    res.cookie(SESSION_COOKIE, cookie, { ...cookieOptions(req), maxAge: SESSION_MS });
    return session;
  };

  api.get('/session', (req, res) => {
    const me = accounts.fromCookies(req.headers.cookie);
    res.json({ accounts: true, signUps: signUpsOpen(db), user: me && publicUser(me.user) } satisfies SessionInfo);
  });

  api.post('/login', async (req, res) => {
    const ip = ipOf(req);
    const key = limitKey(ip);
    const wait = signIns.hit(key, now());
    if (wait) {
      if (signIns.justLocked(key)) accounts.log({ kind: 'login.locked', ip });
      return tooMany(res, wait);
    }
    const { user, ok } = await accounts.checkPassword(req.body?.username, req.body?.password).catch((err) => {
      // Not checked, so not a wrong password.
      signIns.refund(key);
      throw err;
    });
    if (!user || !ok) {
      // Only names of real accounts are logged: people do type their password into the wrong field.
      accounts.log({ kind: 'login.failed', targetId: user?.id, ip });
      return refuse(res, 401, 'wrong_login');
    }
    signIns.refund(key);
    if (user.disabled) {
      // Only told to someone who knows the password.
      accounts.log({ kind: 'login.failed', targetId: user.id, ip, detail: 'disabled' });
      return refuse(res, 403, 'disabled');
    }
    const pause = goodSignIns.hit(user.id, now());
    if (pause) return tooMany(res, pause);
    signIn(req, res, user);
    accounts.log({ kind: 'login.ok', actorId: user.id, ip });
    res.json({ user: publicUser(user) });
  });

  api.post('/logout', (req, res) => {
    const me = accounts.fromCookies(req.headers.cookie);
    if (me) accounts.endSession(me.session);
    res.clearCookie(SESSION_COOKIE, cookieOptions(req));
    res.json({ ok: true });
  });

  // ---------- your own account ----------

  /** The signed-in account, or null after answering 401. */
  const signedIn = (req: Request, res: Response) => {
    const me = accounts.fromCookies(req.headers.cookie);
    if (!me) refuse(res, 401, 'signed_out');
    return me;
  };

  /** Sign this browser in again after ending all of the account's sessions; everyone else's sockets become guests'. */
  const keepOnlyThis = (req: Request, res: Response, userId: string, old: Session) => {
    accounts.renew(old, signIn(req, res, userById(db, userId)!));
    accounts.recheck();
  };

  api.post('/account/ticket', (req, res) => {
    const me = signedIn(req, res);
    if (me) res.json({ ticket: accounts.ticket(me.session) });
  });

  api.get('/account', (req, res) => {
    const me = signedIn(req, res);
    if (me) res.json({ ...publicUser(me.user), createdAt: me.user.createdAt } satisfies AccountInfo);
  });

  api.post('/account/password', async (req, res) => {
    const me = signedIn(req, res);
    if (!me) return;
    const { user, session } = me;
    if (user.owner) return refuse(res, 409, 'owner');
    const next: unknown = req.body?.next;
    if (!isValidPassword(next)) return refuse(res, 400, 'bad_password');
    const ip = ipOf(req);
    const keys = [limitKey(ip), user.id];
    const wait = Math.max(...keys.map((k) => passwordChanges.hit(k, now())));
    if (wait) return tooMany(res, wait);
    if (!(await verifyPassword(req.body?.current, user.passwordHash))) {
      accounts.log({ kind: 'login.failed', targetId: user.id, ip });
      return refuse(res, 401, 'wrong_password');
    }
    const hash = await hashPassword(next);
    // Signed out, disabled or changed elsewhere while we were hashing.
    if (!accounts.check(session)) return refuse(res, 401, 'signed_out');
    setPassword(db, user.id, hash);
    accounts.log({ kind: 'user.passwordChanged', actorId: user.id, ip });
    keepOnlyThis(req, res, user.id, session);
    res.json({ ok: true });
  });

  api.post('/account/sign-out-others', (req, res) => {
    const me = signedIn(req, res);
    if (!me) return;
    const wait = signOutOthers.hit(me.user.id, now());
    if (wait) return tooMany(res, wait);
    endAllSessions(db, me.user.id);
    accounts.log({ kind: 'user.signedOutOthers', actorId: me.user.id, ip: ipOf(req) });
    keepOnlyThis(req, res, me.user.id, me.session);
    res.json({ ok: true });
  });

  // ---------- invite and reset links ----------

  /** Whether this address has tried too many links that don't exist (answers 429 if so). */
  const linksBlocked = (req: Request, res: Response) => {
    const wait = links.wait(limitKey(ipOf(req)), now());
    if (wait) tooMany(res, wait);
    return !!wait;
  };
  const badLink = (req: Request, res: Response, state: string) => {
    if (state === 'not_found') links.hit(limitKey(ipOf(req)), now());
    refuse(res, state === 'not_found' ? 404 : 410, state);
  };

  const tokenOf = (req: Request) => (typeof req.body?.token === 'string' ? req.body.token : '');
  /** Whether this address has used good links too often (answers 429 if so). Asked just before hashing. */
  const usesBlocked = (req: Request, res: Response) => {
    const wait = linkUses.hit(limitKey(ipOf(req)), now());
    if (wait) tooMany(res, wait);
    return !!wait;
  };

  /** Counted, so that neither invites nor signing up can be used to look up who has an account here. */
  const nameTaken = (req: Request, res: Response) => {
    links.hit(limitKey(ipOf(req)), now());
    refuse(res, 409, 'taken');
  };

  api.post('/signup', async (req, res) => {
    if (!signUpsOpen(db)) return refuse(res, 403, 'signups_closed');
    if (linksBlocked(req, res)) return;
    const username = cleanUsername(req.body?.username);
    if (!username) return refuse(res, 400, 'bad_username');
    const password: unknown = req.body?.password;
    if (!isValidPassword(password)) return refuse(res, 400, 'bad_password');
    if (userByName(db, username)) return nameTaken(req, res);
    const key = limitKey(ipOf(req));
    const wait = signUps.hit(key, now());
    if (wait) return tooMany(res, wait);
    const hash = await hashPassword(password).catch((err) => {
      // Too busy: no account was made.
      signUps.refund(key);
      throw err;
    });
    // Checked again after hashing: sign-up may have been closed, or the name taken, meanwhile.
    const user = signUp(db, username, hash, now());
    if (user === 'taken') return nameTaken(req, res);
    if (user === 'signups_closed') return refuse(res, 403, user);
    accounts.log({ kind: 'user.joined', actorId: user.id, ip: ipOf(req) });
    signIn(req, res, user);
    res.json({ user: publicUser(user) });
  });

  api.post('/invites/check', (req, res) => {
    if (linksBlocked(req, res)) return;
    const state = inviteState(db, tokenOf(req), now());
    if (state !== 'valid') return badLink(req, res, state);
    res.json({ ok: true });
  });

  api.post('/invites/accept', async (req, res) => {
    if (linksBlocked(req, res)) return;
    const token = tokenOf(req);
    const state = inviteState(db, token, now());
    if (state !== 'valid') return badLink(req, res, state);
    const username = cleanUsername(req.body?.username);
    if (!username) return refuse(res, 400, 'bad_username');
    const password: unknown = req.body?.password;
    if (!isValidPassword(password)) return refuse(res, 400, 'bad_password');
    if (userByName(db, username)) return nameTaken(req, res);
    if (usesBlocked(req, res)) return;
    // Checked again after hashing: another request may have used the link, or taken the name, meanwhile.
    const user = redeemInvite(db, token, username, await hashPassword(password), now());
    if (user === 'taken') return nameTaken(req, res);
    if (typeof user === 'string') return badLink(req, res, user);
    accounts.log({ kind: 'invite.used', actorId: user.id, ip: ipOf(req) });
    signIn(req, res, user);
    res.json({ user: publicUser(user) });
  });

  api.post('/resets/check', (req, res) => {
    if (linksBlocked(req, res)) return;
    const { state, user } = resetState(db, tokenOf(req), now());
    if (!user) return badLink(req, res, state);
    res.json({ username: user.username });
  });

  api.post('/resets/use', async (req, res) => {
    if (linksBlocked(req, res)) return;
    const token = tokenOf(req);
    const { state, user } = resetState(db, token, now());
    if (!user) return badLink(req, res, state);
    const password: unknown = req.body?.password;
    if (!isValidPassword(password)) return refuse(res, 400, 'bad_password');
    if (usesBlocked(req, res)) return;
    if (!redeemReset(db, token, await hashPassword(password), now())) return badLink(req, res, 'used');
    accounts.log({ kind: 'reset.used', actorId: user.id, ip: ipOf(req) });
    accounts.recheck();
    res.json({ ok: true });
  });

  api.use('/admin', adminRoutes(accounts, sections));
  api.use(((err, _req, res, _next) => {
    const status = err.status ?? 500;
    if (status === 503) return refuse(res.set('Retry-After', '5'), 503, 'busy');
    if (status === 500) console.error('[accounts] request failed', err);
    refuse(res, status, status === 500 ? 'server_error' : 'bad_request');
  }) as express.ErrorRequestHandler);
  return api;
}

/**
 * The admin page's API, under /api/admin. The owner's session is checked here once, for every route.
 *
 *   GET  /users          PATCH /users/:id {username?, disabled?}      DELETE /users/:id
 *   POST /users/:id/sign-out                                          POST /users/:id/reset → a link
 *   GET  /invites        POST /invites {note?, days?} → a link        DELETE /invites/:id
 *   GET  /settings       PATCH /settings {signUps}
 *   GET  /activity?kinds=a,b&before=id → {events, more}
 */
function adminRoutes(accounts: Accounts, sections?: express.Router): express.Router {
  const { db, now } = accounts;
  const admin = express.Router();

  admin.use((req, res, next) => {
    const me = accounts.fromCookies(req.headers.cookie);
    if (!me) return refuse(res, 401, 'signed_out');
    if (!me.user.owner) return refuse(res, 403, 'owner_only');
    res.locals.me = me.user;
    next();
  });

  const log = (req: Request, res: Response, event: Omit<Parameters<Accounts['log']>[0], 'actorId' | 'ip'>) => accounts.log({ ...event, actorId: res.locals.me.id, ip: ipOf(req) });

  /** A member's account to change, or null after answering. The owner's comes from the server's settings. */
  const member = (req: Request<{ id: string }>, res: Response): User | null => {
    const user = userById(db, req.params.id);
    if (user && !user.owner) return user;
    refuse(res, user ? 409 : 404, user ? 'owner' : 'not_found');
    return null;
  };

  admin.get('/users', (_req, res) => {
    const online = accounts.online();
    res.json(
      listUsers(db).map(
        (u): AdminUser => ({ ...publicUser(u), id: u.id, disabled: u.disabled, createdAt: u.createdAt, online: online.has(u.id), lastSeenAt: online.has(u.id) ? now() : u.lastSeenAt }),
      ),
    );
  });

  admin.patch('/users/:id', (req, res) => {
    const { username: name, disabled } = req.body ?? {};
    const username = name === undefined ? undefined : cleanUsername(name);
    if (username === null) return refuse(res, 400, 'bad_username');
    if (disabled !== undefined && typeof disabled !== 'boolean') return refuse(res, 400, 'bad_request');
    const user = member(req, res);
    if (!user) return;
    if (username && username !== user.username) {
      if (!renameUser(db, user.id, username)) return refuse(res, 409, 'taken');
      log(req, res, { kind: 'user.renamed', targetId: user.id, detail: user.username });
      accounts.refreshPages(user.id);
    }
    if (disabled !== undefined && disabled !== user.disabled) {
      setDisabled(db, user.id, disabled);
      log(req, res, { kind: disabled ? 'user.disabled' : 'user.enabled', targetId: user.id });
      accounts.recheck();
    }
    res.json({ ok: true });
  });

  admin.delete('/users/:id', (req, res) => {
    const user = member(req, res);
    if (!user) return;
    deleteUser(db, user.id);
    log(req, res, { kind: 'user.deleted', detail: user.username });
    accounts.recheck();
    res.json({ ok: true });
  });

  admin.post('/users/:id/sign-out', (req, res) => {
    const user = member(req, res);
    if (!user) return;
    endAllSessions(db, user.id);
    log(req, res, { kind: 'user.signedOut', targetId: user.id });
    accounts.recheck();
    res.json({ ok: true });
  });

  admin.post('/users/:id/reset', (req, res) => {
    const user = member(req, res);
    if (!user) return;
    log(req, res, { kind: 'reset.created', targetId: user.id });
    res.json(createReset(db, user.id, now()));
  });

  admin.get('/invites', (_req, res) => void res.json(listInvites(db)));

  admin.post('/invites', (req, res) => {
    const days: unknown = req.body?.days ?? INVITE_DAYS.default;
    if (!Number.isInteger(days) || (days as number) < INVITE_DAYS.min || (days as number) > INVITE_DAYS.max) return refuse(res, 400, 'bad_days');
    const note = cleanNote(req.body?.note);
    log(req, res, { kind: 'invite.created', detail: note });
    res.json(createInvite(db, note, (days as number) * DAY, now()));
  });

  admin.delete('/invites/:id', (req, res) => {
    const note = revokeInvite(db, Number(req.params.id));
    if (note === undefined) return refuse(res, 404, 'not_found');
    log(req, res, { kind: 'invite.revoked', detail: note });
    res.json({ ok: true });
  });

  admin.get('/settings', (_req, res) => void res.json({ signUps: signUpsOpen(db) } satisfies AdminSettings));

  admin.patch('/settings', (req, res) => {
    const open: unknown = req.body?.signUps;
    if (typeof open !== 'boolean') return refuse(res, 400, 'bad_request');
    if (open !== signUpsOpen(db)) {
      setSignUps(db, open);
      log(req, res, { kind: open ? 'signups.opened' : 'signups.closed' });
    }
    res.json({ signUps: open } satisfies AdminSettings);
  });

  admin.get('/activity', (req, res) => {
    const kinds = String(req.query.kinds ?? '').split(',').filter(Boolean);
    const before = req.query.before === undefined ? undefined : Number(req.query.before);
    if (!kinds.every(isActivityKind) || (before !== undefined && !Number.isSafeInteger(before))) return refuse(res, 400, 'bad_request');
    const events = listActivity(db, { limit: ACTIVITY_PAGE + 1, before, kinds });
    res.json({ events: events.slice(0, ACTIVITY_PAGE), more: events.length > ACTIVITY_PAGE });
  });

  if (sections) admin.use(sections);
  return admin;
}
