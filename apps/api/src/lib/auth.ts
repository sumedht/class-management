import { createHash, randomBytes, randomInt } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { AppRole, SessionUser } from '@kc/shared';
import { schema, type Db, type DbOrTx } from '../db/client';
import { forbidden, unauthorized } from './errors';

/* ------------------------------------------------------------------ passwords */

// Argon2id with the library defaults (19 MiB memory, 2 passes): OWASP's minimum profile.
export const hashSecret = (plain: string) => hash(plain);
export const verifySecret = (hashed: string, plain: string) =>
  verify(hashed, plain).catch(() => false);

/** Compared against when the username does not exist, so both paths take the same time. */
let dummyHash: Promise<string> | undefined;
export async function dummyVerify(plain: string) {
  dummyHash ??= hashSecret('not-a-real-password');
  await verifySecret(await dummyHash, plain);
  return false;
}

/** 4-digit PIN as in the designs (staff and parent portal). Lockout makes guessing impractical. */
export const newPin = () => String(randomInt(0, 10_000)).padStart(4, '0');

export const LOCKOUT = { maxFailures: 5, minutes: 15 };

/* ------------------------------------------------------------------ sessions */

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const SESSION = {
  cookie: 'kc_session',
  idleRemembered: 30 * DAY,
  idleShared: 12 * HOUR,
  absolute: 90 * DAY,
  touchEvery: 5 * 60_000,
};

export const sha256 = (token: string) => createHash('sha256').update(token).digest('hex');

export interface Actor {
  kind: 'staff' | 'guardian';
  id: string;
  sessionId: string;
  ip: string | null;
  role: AppRole;
  /** Teachers: the batches they teach. Owner: empty (sees all). */
  batchIds: string[];
  /** Guardians: the child they signed in for. */
  studentId?: string;
  user: SessionUser;
}

export async function createSession(
  db: DbOrTx,
  p: {
    principalType: 'staff' | 'guardian';
    principalId: string;
    studentId?: string;
    remember: boolean;
    client: 'web' | 'android' | 'ios';
    ip: string | null;
    userAgent: string | undefined;
  },
) {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  const idle = p.remember ? SESSION.idleRemembered : SESSION.idleShared;
  const [row] = await db
    .insert(schema.sessions)
    .values({
      tokenHash: sha256(token),
      principalType: p.principalType,
      principalId: p.principalId,
      studentId: p.studentId,
      client: p.client,
      ip: p.ip,
      userAgent: p.userAgent?.slice(0, 300),
      idleExpiresAt: new Date(now + idle),
      expiresAt: new Date(now + SESSION.absolute),
    })
    .returning({ id: schema.sessions.id });
  return { token, sessionId: row!.id, maxAgeSeconds: p.remember ? idle / 1000 : undefined };
}

export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';

export async function staffProfile(db: DbOrTx, staffId: string): Promise<SessionUser | null> {
  const u = await db.query.staffUsers.findFirst({ where: eq(schema.staffUsers.id, staffId) });
  if (!u || u.disabledAt) return null;
  const batchIds =
    u.role === 'owner'
      ? []
      : (
          await db
            .select({ id: schema.teacherBatches.batchId })
            .from(schema.teacherBatches)
            .where(eq(schema.teacherBatches.staffUserId, u.id))
        ).map((r) => r.id);
  return {
    id: u.id,
    name: u.fullName,
    initials: initialsOf(u.fullName),
    role: u.role,
    subject: u.subject || undefined,
    batchIds,
  };
}

export async function guardianProfile(
  db: DbOrTx,
  guardianId: string,
  studentId: string,
): Promise<SessionUser | null> {
  const [g] = await db
    .select({ name: schema.guardians.fullName })
    .from(schema.guardians)
    .innerJoin(
      schema.studentGuardians,
      and(
        eq(schema.studentGuardians.guardianId, schema.guardians.id),
        eq(schema.studentGuardians.studentId, studentId),
      ),
    )
    .where(eq(schema.guardians.id, guardianId));
  if (!g) return null;
  return {
    id: guardianId,
    name: g.name,
    initials: initialsOf(g.name),
    role: 'parent',
    studentId,
    batchIds: [],
  };
}

/** Looks up a session token. Returns null if it is unknown, revoked, expired or idle too long. */
export async function resolveSession(
  db: Db,
  token: string,
  ip: string | null,
): Promise<Actor | null> {
  const now = new Date();
  const s = await db.query.sessions.findFirst({
    where: and(
      eq(schema.sessions.tokenHash, sha256(token)),
      isNull(schema.sessions.revokedAt),
      gt(schema.sessions.expiresAt, now),
      gt(schema.sessions.idleExpiresAt, now),
    ),
  });
  if (!s) return null;

  const user =
    s.principalType === 'staff'
      ? await staffProfile(db, s.principalId)
      : await guardianProfile(db, s.principalId, s.studentId!);
  if (!user) return null;

  // Slide the idle window, at most once every few minutes to keep writes low.
  if (now.getTime() - s.lastSeenAt.getTime() > SESSION.touchEvery) {
    const idle =
      s.idleExpiresAt.getTime() - s.lastSeenAt.getTime() > SESSION.idleShared
        ? SESSION.idleRemembered
        : SESSION.idleShared;
    await db
      .update(schema.sessions)
      .set({ lastSeenAt: now, idleExpiresAt: new Date(now.getTime() + idle) })
      .where(eq(schema.sessions.id, s.id));
  }

  return {
    kind: s.principalType,
    id: s.principalId,
    sessionId: s.id,
    ip,
    role: user.role,
    batchIds: user.batchIds,
    studentId: user.studentId,
    user,
  };
}

export async function revokeSessions(
  db: DbOrTx,
  principalType: 'staff' | 'guardian',
  principalId: string,
  reason: string,
) {
  await db
    .update(schema.sessions)
    .set({ revokedAt: sql`now()`, revokedReason: reason })
    .where(
      and(
        eq(schema.sessions.principalType, principalType),
        eq(schema.sessions.principalId, principalId),
        isNull(schema.sessions.revokedAt),
      ),
    );
}

/* ------------------------------------------------------------------ guards */

export function requireOwner(a: Actor | null): Actor {
  if (!a) throw unauthorized();
  if (a.role !== 'owner') throw forbidden();
  return a;
}
export function requireStaff(a: Actor | null): Actor {
  if (!a) throw unauthorized();
  if (a.kind !== 'staff') throw forbidden();
  return a;
}
export function requireParent(a: Actor | null): Actor & { studentId: string } {
  if (!a) throw unauthorized();
  if (a.role !== 'parent' || !a.studentId) throw forbidden();
  return a as Actor & { studentId: string };
}
export const canSeeBatch = (a: Actor, batchId: string) =>
  a.role === 'owner' || a.batchIds.includes(batchId);
