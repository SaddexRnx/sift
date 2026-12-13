/**
 * Accounts, sessions and the bootstrap admin.
 *
 * Passwords use scrypt (built into Node). Session tokens are random, stored
 * hashed, and never leave an HttpOnly cookie.
 */
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Ctx } from './http.ts';
import { unauthorized, forbidden, setCookie, parseCookies, sha256, randomToken, HttpError } from './http.ts';
import { getDb, nowIso } from './db.ts';

const SESSION_COOKIE = 'sift_session';
const SESSION_DAYS = 30;

export type User = { id: number; email: string; name: string; role: string };

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const key = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$16384$8$1$${salt}$${key}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  try {
    const [algo, N, r, p, salt, key] = stored.split('$');
    if (algo !== 'scrypt') return false;
    const got = scryptSync(password, salt, 64, { N: Number(N), r: Number(r), p: Number(p) });
    const want = Buffer.from(key, 'hex');
    return got.length === want.length && timingSafeEqual(got, want);
  } catch {
    return false;
  }
}

export function createSession(userId: number, ip: string, ua: string, res: Ctx['res']) {
  const token = randomToken(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  getDb()
    .prepare('INSERT INTO sessions(token_hash, user_id, created_at, expires_at, ip, ua) VALUES(?,?,?,?,?,?)')
    .run(sha256(token), userId, nowIso(), expires, ip, ua.slice(0, 250));
  setCookie(res, SESSION_COOKIE, token, {
    maxAge: SESSION_DAYS * 86400,
    secure: process.env.SECURE_COOKIES === 'true',
  });
  return token;
}

export function destroySession(ctx: Ctx) {
  const token = parseCookies(ctx.req.headers.cookie || '')[SESSION_COOKIE];
  if (token) getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  setCookie(ctx.res, SESSION_COOKIE, '', { maxAge: 0 });
}

/** Resolve the caller from a session cookie or a Bearer API key. */
export function resolveUser(ctx: Ctx): User | null {
  const apiKey = process.env.API_KEY;
  if (apiKey) {
    const header = String(ctx.req.headers.authorization || '');
    // The key is for read-only automation: it authenticates reads and nothing else.
    const reading = ctx.req.method === 'GET' || ctx.req.method === 'HEAD';
    // Hashes first, so the comparison takes the same time whatever was sent.
    if (reading && header.startsWith('Bearer ') && timingSafeEqual(Buffer.from(sha256(header.slice(7))), Buffer.from(sha256(apiKey)))) {
      const admin = getDb()
        .prepare("SELECT id, email, name, role FROM users WHERE role = 'admin' ORDER BY id LIMIT 1")
        .get() as User | undefined;
      return admin || null;
    }
  }
  const token = parseCookies(ctx.req.headers.cookie || '')[SESSION_COOKIE];
  if (!token) return null;
  const row = getDb()
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, s.expires_at
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?`
    )
    .get(sha256(token)) as (User & { expires_at: string }) | undefined;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
    return null;
  }
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

export function requireUser(ctx: Ctx): User {
  if (!ctx.user) throw unauthorized();
  return ctx.user;
}

export function requireAdmin(ctx: Ctx): User {
  const u = requireUser(ctx);
  if (u.role !== 'admin') throw forbidden('Admins only');
  return u;
}

export function createUser(email: string, password: string, name: string, role = 'member'): User {
  const db = getDb();
  const normalized = email.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalized)) throw new HttpError(400, 'That email looks wrong', 'bad_email');
  if (password.length < 8) throw new HttpError(400, 'Use at least 8 characters', 'weak_password');
  const exists = db.prepare('SELECT id FROM users WHERE email = ?').get(normalized);
  if (exists) throw new HttpError(409, 'That email already has an account', 'email_taken');
  const info = db
    .prepare('INSERT INTO users(email, name, password_hash, role, created_at) VALUES(?,?,?,?,?)')
    .run(normalized, name.slice(0, 80), hashPassword(password), role, nowIso());
  const id = Number(info.lastInsertRowid);
  db.prepare(
    `INSERT INTO profiles(user_id, updated_at) VALUES(?, ?)
     ON CONFLICT(user_id) DO NOTHING`
  ).run(id, nowIso());
  return { id, email: normalized, name: name.slice(0, 80), role };
}

/** First boot: create the admin from env, or from a printed one-time password. */
export function bootstrapAdmin(): { email: string; password: string } | null {
  const db = getDb();
  const count = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as any).n as number;
  if (count > 0) return null;
  if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
    createUser(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD, 'Admin', 'admin');
    return { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD };
  }
  if (process.env.REGISTRATION === 'closed') return null;
  return null;
}

export function registrationMode(): 'open' | 'invite' | 'closed' {
  const v = (process.env.REGISTRATION || 'open').toLowerCase();
  return v === 'invite' || v === 'closed' ? v : 'open';
}

export function consumeInvite(code: string): boolean {
  const db = getDb();
  const row = db.prepare('SELECT code, used_by FROM invites WHERE code = ?').get(code.trim().toUpperCase()) as any;
  if (!row || row.used_by) return false;
  return true;
}

export function markInvite(code: string, userId: number) {
  getDb()
    .prepare('UPDATE invites SET used_by = ?, used_at = ? WHERE code = ?')
    .run(userId, nowIso(), code.trim().toUpperCase());
}

export function purgeExpiredSessions() {
  getDb().prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowIso());
}
