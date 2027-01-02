import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { db, nowIso, withTx } from './db.ts';
import { HttpError } from './errors.ts';

export type StaffRole = 'owner' | 'manager' | 'cashier';
export const STAFF_ROLES: StaffRole[] = ['owner', 'manager', 'cashier'];

export interface AuthUser {
  /** Effective shop owner id — all shop data is scoped to this (back-compatible). */
  uid: string;
  /** Actual logged-in user id. */
  userId: string;
  username: string;
  displayName: string;
  role: StaffRole;
  shopOwnerId: string;
}

/**
 * Resolves which shop a logged-in user acts on: their earliest staff
 * membership in someone else's shop, else their own shop (role 'owner').
 */
export function resolveActiveShop(userId: string): { shopOwnerId: string; role: StaffRole } {
  const row = db
    .prepare(
      `SELECT owner_id, role FROM shop_members
        WHERE user_id = ? AND owner_id != ?
        ORDER BY created_at ASC LIMIT 1`
    )
    .get(userId, userId) as unknown as { owner_id: string; role: string } | undefined;
  if (row) {
    return {
      shopOwnerId: row.owner_id,
      role: STAFF_ROLES.includes(row.role as StaffRole) ? (row.role as StaffRole) : 'cashier',
    };
  }
  return { shopOwnerId: userId, role: 'owner' };
}

export function buildAuthUser(row: { id: string; username: string; display_name: string }): AuthUser {
  const { shopOwnerId, role } = resolveActiveShop(row.id);
  return {
    uid: shopOwnerId,
    userId: row.id,
    username: row.username,
    displayName: row.display_name,
    role,
    shopOwnerId,
  };
}

export const SESSION_COOKIE = 'ls_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// ---- Password hashing (scrypt, salted, timing-safe compare) ----

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const expected = Buffer.from(parts[2], 'hex');
  if (expected.length === 0) return false;
  const actual = scryptSync(password, parts[1], expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// ---- Cookie helpers ----

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

// ---- Sessions (stored in SQLite, referenced by an httpOnly cookie) ----

interface SessionUserRow {
  id: string;
  username: string;
  display_name: string;
  expires_at: string;
}

export function createSession(uid: string): { token: string; maxAgeSec: number } {
  const token = randomBytes(32).toString('hex');
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
    token,
    uid,
    new Date(now + SESSION_TTL_MS).toISOString(),
    new Date(now).toISOString()
  );
  // Opportunistic cleanup of expired sessions.
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date(now).toISOString());
  return { token, maxAgeSec: Math.floor(SESSION_TTL_MS / 1000) };
}

export function destroySession(token: string): void {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

export function setSessionCookie(res: Response, token: string, maxAgeSec: number): void {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=${maxAgeSec}`);
}

export function clearSessionCookie(res: Response): void {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; HttpOnly; Secure; Path=/; SameSite=Lax; Max-Age=0`);
}

export function getSessionToken(req: Request): string | null {
  return parseCookies(req.headers.cookie)[SESSION_COOKIE] || null;
}

export function getUserFromRequest(req: Request): AuthUser | null {
  const token = getSessionToken(req);
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token = ?`
    )
    .get(token) as unknown as SessionUserRow | undefined;
  if (!row) return null;
  if (row.expires_at <= nowIso()) {
    destroySession(token);
    return null;
  }
  return buildAuthUser(row);
}

type AuthedRequest = Request & { user?: AuthUser };

/** Express middleware: rejects unauthenticated requests with 401 and attaches `req.user`. */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const user = getUserFromRequest(req);
  if (!user) {
    res.status(401).json({ error: 'Please sign in to continue.' });
    return;
  }
  (req as AuthedRequest).user = user;
  next();
}

/** Middleware: only the given roles may proceed (403 otherwise). Place after requireAuth. */
export function requireRole(...roles: StaffRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = getUserFromRequest(req);
    if (!user) {
      _res.status(401).json({ error: 'Please sign in to continue.' });
      return;
    }
    if (!roles.includes(user.role)) {
      _res.status(403).json({ error: `This action needs a ${roles.join(' or ')} role.` });
      return;
    }
    next();
  };
}

// ---- Staff management (Owner creates Manager/Cashier accounts for their shop) ----

export interface StaffMember {
  userId: string;
  username: string;
  displayName: string;
  role: StaffRole;
  hasPin: boolean;
  createdAt: string;
}

export function listStaff(shopOwnerId: string): StaffMember[] {
  const rows = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, m.role, m.pin_hash, m.created_at
         FROM shop_members m JOIN users u ON u.id = m.user_id
        WHERE m.owner_id = ? AND m.user_id != ?
        ORDER BY m.created_at ASC`
    )
    .all(shopOwnerId, shopOwnerId) as unknown as {
    id: string; username: string; display_name: string; role: string; pin_hash: string; created_at: string;
  }[];
  return rows.map((r) => ({
    userId: r.id,
    username: r.username,
    displayName: r.display_name,
    role: STAFF_ROLES.includes(r.role as StaffRole) ? (r.role as StaffRole) : 'cashier',
    hasPin: Boolean(r.pin_hash),
    createdAt: r.created_at,
  }));
}

export function createStaff(
  shopOwnerId: string,
  input: { username: string; password: string; displayName?: string; role: string; pin?: string }
): StaffMember {
  const role = input.role === 'manager' ? 'manager' : 'cashier';
  const username = input.username;
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (existing) throw new HttpError(409, 'That username is already taken.');
  const userId = `usr_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const now = nowIso();
  withTx(() => {
    db.prepare('INSERT INTO users (id, username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(userId, username, (input.displayName ?? username).slice(0, 60), hashPassword(input.password), now);
    db.prepare(
      'INSERT INTO shop_members (owner_id, user_id, role, pin_hash, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(shopOwnerId, userId, role, input.pin ? hashPassword(input.pin) : '', now);
  });
  return { userId, username, displayName: input.displayName ?? username, role, hasPin: Boolean(input.pin), createdAt: now };
}

export function updateStaffRole(shopOwnerId: string, targetUserId: string, roleRaw: string, pin: string | undefined): StaffMember {
  const role = STAFF_ROLES.includes(roleRaw as StaffRole) && roleRaw !== 'owner' ? (roleRaw as StaffRole) : null;
  if (!role) throw new HttpError(400, 'Role must be manager or cashier.');
  return withTx(() => {
    if (pin !== undefined) {
      const res = db.prepare('UPDATE shop_members SET role = ?, pin_hash = ? WHERE owner_id = ? AND user_id = ? AND user_id != ?')
        .run(role, pin ? hashPassword(pin) : '', shopOwnerId, targetUserId, shopOwnerId);
      if (Number(res.changes) === 0) throw new HttpError(404, 'Staff member not found.');
    } else {
      const res = db.prepare('UPDATE shop_members SET role = ? WHERE owner_id = ? AND user_id = ? AND user_id != ?')
        .run(role, shopOwnerId, targetUserId, shopOwnerId);
      if (Number(res.changes) === 0) throw new HttpError(404, 'Staff member not found.');
    }
    const row = db
      .prepare('SELECT u.id, u.username, u.display_name, m.role, m.pin_hash, m.created_at FROM shop_members m JOIN users u ON u.id = m.user_id WHERE m.owner_id = ? AND m.user_id = ?')
      .get(shopOwnerId, targetUserId) as unknown as { id: string; username: string; display_name: string; role: string; pin_hash: string; created_at: string };
    return {
      userId: row.id, username: row.username, displayName: row.display_name,
      role: row.role as StaffRole, hasPin: Boolean(row.pin_hash), createdAt: row.created_at,
    };
  });
}

export function deleteStaff(shopOwnerId: string, targetUserId: string): void {
  if (targetUserId === shopOwnerId) throw new HttpError(400, 'The shop owner cannot be removed as staff.');
  withTx(() => {
    const member = db.prepare('SELECT user_id FROM shop_members WHERE owner_id = ? AND user_id = ?').get(shopOwnerId, targetUserId);
    if (!member) throw new HttpError(404, 'Staff member not found.');
    db.prepare('DELETE FROM shop_members WHERE user_id = ?').run(targetUserId);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetUserId);
    db.prepare('DELETE FROM users WHERE id = ?').run(targetUserId);
  });
}

/**
 * Sets the caller's own manager-approval PIN (managers: in their shop's member
 * row; owners: a self-row). PIN must be 4 digits.
 */
export function setOwnPin(user: AuthUser, pin: string): void {
  if (!/^\d{4}$/.test(pin)) throw new HttpError(400, 'PIN must be exactly 4 digits.');
  if (user.role === 'cashier') throw new HttpError(403, 'Only the owner or a manager can set an approval PIN.');
  const now = nowIso();
  db.prepare(
    `INSERT INTO shop_members (owner_id, user_id, role, pin_hash, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(owner_id, user_id) DO UPDATE SET pin_hash = excluded.pin_hash`
  ).run(user.shopOwnerId, user.userId, user.role, hashPassword(pin), now);
}

/** Verifies a manager/owner PIN for a shop; issues a short-lived approval token on success. */
const approvals = new Map<string, { shopOwnerId: string; expiresAt: number }>();
const APPROVAL_TTL_MS = 2 * 60 * 1000;

export function verifyManagerPin(shopOwnerId: string, pin: string): string | null {
  if (!/^\d{4,8}$/.test(pin)) return null;
  const rows = db
    .prepare("SELECT pin_hash FROM shop_members WHERE owner_id = ? AND role IN ('manager','owner') AND pin_hash != ''")
    .all(shopOwnerId) as unknown as { pin_hash: string }[];
  for (const r of rows) {
    if (verifyPassword(pin, r.pin_hash)) {
      const token = randomBytes(16).toString('hex');
      approvals.set(token, { shopOwnerId, expiresAt: Date.now() + APPROVAL_TTL_MS });
      return token;
    }
  }
  return null;
}

/**
 * Validates an approval token (reusable within its 2-minute TTL so a
 * multi-line POS cart can use it for every line; expired entries are pruned).
 */
export function consumeApproval(shopOwnerId: string, token: string): boolean {
  const entry = approvals.get(token);
  if (!entry) return false;
  if (entry.expiresAt <= Date.now()) {
    approvals.delete(token);
    return false;
  }
  return entry.shopOwnerId === shopOwnerId;
}

// ---- SaaS subscription state (Phase 5c) ----

export interface SubscriptionState {
  planStatus: string;
  trialEndsAt: string;
  subscriptionEndsAt: string;
}

export function getSubscriptionState(shopOwnerId: string): SubscriptionState | null {
  const row = db
    .prepare('SELECT plan_status, trial_ends_at, subscription_ends_at FROM shops WHERE owner_id = ?')
    .get(shopOwnerId) as unknown as
    | { plan_status: string; trial_ends_at: string; subscription_ends_at: string }
    | undefined;
  if (!row) return null;
  return {
    planStatus: row.plan_status,
    trialEndsAt: row.trial_ends_at ?? '',
    subscriptionEndsAt: row.subscription_ends_at ?? '',
  };
}

/**
 * Locked = trial ended with no active subscription, or subscription lapsed.
 * Shops created before Phase 5c are 'active' with no end date (grandfathered).
 */
export function isSubscriptionLocked(state: SubscriptionState | null): boolean {
  if (!state) return false;
  const now = Date.now();
  const subEnd = state.subscriptionEndsAt ? Date.parse(state.subscriptionEndsAt) : NaN;
  if (!Number.isNaN(subEnd) && subEnd > now) return false;
  if (state.planStatus === 'trial') {
    const trialEnd = state.trialEndsAt ? Date.parse(state.trialEndsAt) : NaN;
    return Number.isNaN(trialEnd) ? false : trialEnd <= now;
  }
  if (state.planStatus === 'active') {
    return !Number.isNaN(subEnd) && subEnd <= now;
  }
  if (state.planStatus === 'cancelled') return Number.isNaN(subEnd) || subEnd <= now;
  if (state.planStatus === 'suspended') return true;
  return false;
}

/** Returns the signed-in user attached by `requireAuth` (or throws 401). */
export function authUser(req: Request): AuthUser {
  const user = (req as AuthedRequest).user;
  if (!user) throw new HttpError(401, 'Please sign in to continue.');
  return user;
}
