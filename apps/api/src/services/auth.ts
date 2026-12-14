import { loginSchema, type SessionUser } from '@kc/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { schema, type Db } from '../db/client';
import { audit } from '../lib/audit';
import {
  LOCKOUT,
  createSession,
  dummyVerify,
  guardianProfile,
  staffProfile,
  verifySecret,
  type Actor,
} from '../lib/auth';
import { HttpError, parse, unauthorized } from '../lib/errors';

const { staffUsers, guardians, students, studentGuardians } = schema;

const bodySchema = loginSchema.extend({
  as: z.enum(['owner', 'teacher', 'parent']).default('owner'),
  client: z.enum(['web', 'android', 'ios']).default('web'),
});

// Same message whether or not the username exists.
const wrong = () => new HttpError(401, 'INVALID_CREDENTIALS', 'Username or password is incorrect.');
const locked = () =>
  new HttpError(429, 'LOCKED', 'Too many attempts. Try again in 15 minutes or ask the office.');

type Ctx = { ip: string | null; userAgent?: string };

/** Records a failed attempt; the 5th in a row locks the account for 15 minutes. */
const failUpdate = (table: typeof staffUsers | typeof guardians) => ({
  failedLogins: sql`case when ${table.failedLogins} + 1 >= ${LOCKOUT.maxFailures} then 0 else ${table.failedLogins} + 1 end`,
  lockedUntil: sql`case when ${table.failedLogins} + 1 >= ${LOCKOUT.maxFailures}
    then now() + make_interval(mins => ${LOCKOUT.minutes}) else ${table.lockedUntil} end`,
});

export async function login(db: Db, input: unknown, ctx: Ctx) {
  const data = parse(bodySchema, input);
  return data.as === 'parent' ? parentLogin(db, data, ctx) : staffLogin(db, data, ctx);
}

type LoginData = z.infer<typeof bodySchema>;

async function staffLogin(db: Db, d: LoginData, ctx: Ctx) {
  let username = d.username.trim().toLowerCase();
  // Teachers type their mobile number; accept +91 and spaces.
  const digits = username.replace(/[\s-]/g, '').replace(/^\+?91(?=\d{10}$)/, '');
  if (/^\d{10}$/.test(digits)) username = digits;

  const u = await db.query.staffUsers.findFirst({ where: eq(staffUsers.username, username) });
  if (!u || u.disabledAt) {
    await dummyVerify(d.password);
    throw wrong();
  }
  if (u.lockedUntil && u.lockedUntil > new Date()) throw locked();
  if (!(await verifySecret(u.passwordHash, d.password))) {
    await db.update(staffUsers).set(failUpdate(staffUsers)).where(eq(staffUsers.id, u.id));
    await audit(db, null, 'auth.login_failed', { type: 'staff_user', id: u.id });
    throw wrong();
  }
  await db
    .update(staffUsers)
    .set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() })
    .where(eq(staffUsers.id, u.id));
  const s = await createSession(db, {
    principalType: 'staff',
    principalId: u.id,
    remember: d.keepSignedIn,
    client: d.client,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
  });
  const user = (await staffProfile(db, u.id))!;
  await audit(db, actorOf(user, s.sessionId, ctx), 'auth.login', { type: 'staff_user', id: u.id });
  return { ...s, user };
}

/** Parent portal: student roll number + PIN issued by the office. */
async function parentLogin(db: Db, d: LoginData, ctx: Ctx) {
  const [row] = await db
    .select({ guardian: guardians, studentId: students.id })
    .from(students)
    .innerJoin(
      studentGuardians,
      and(eq(studentGuardians.studentId, students.id), eq(studentGuardians.isPrimary, true)),
    )
    .innerJoin(guardians, eq(guardians.id, studentGuardians.guardianId))
    .where(
      and(sql`lower(${students.rollNo}) = lower(${d.username.trim()})`, isNull(students.deletedAt)),
    );
  const g = row?.guardian;
  if (!g || !g.portalPinHash) {
    await dummyVerify(d.password);
    throw wrong();
  }
  if (g.lockedUntil && g.lockedUntil > new Date()) throw locked();
  if (!(await verifySecret(g.portalPinHash, d.password))) {
    await db.update(guardians).set(failUpdate(guardians)).where(eq(guardians.id, g.id));
    throw wrong();
  }
  await db
    .update(guardians)
    .set({ failedLogins: 0, lockedUntil: null })
    .where(eq(guardians.id, g.id));
  const s = await createSession(db, {
    principalType: 'guardian',
    principalId: g.id,
    studentId: row.studentId,
    remember: d.keepSignedIn,
    client: d.client,
    ip: ctx.ip,
    userAgent: ctx.userAgent,
  });
  const user = (await guardianProfile(db, g.id, row.studentId))!;
  await audit(db, actorOf(user, s.sessionId, ctx), 'auth.login', { type: 'guardian', id: g.id });
  return { ...s, user };
}

const actorOf = (user: SessionUser, sessionId: string, ctx: Ctx): Actor => ({
  kind: user.role === 'parent' ? 'guardian' : 'staff',
  id: user.id,
  sessionId,
  ip: ctx.ip,
  role: user.role,
  batchIds: user.batchIds,
  studentId: user.studentId,
  user,
});

export async function logout(db: Db, actor: Actor | null) {
  if (!actor) throw unauthorized();
  await db
    .update(schema.sessions)
    .set({ revokedAt: new Date(), revokedReason: 'logout' })
    .where(eq(schema.sessions.id, actor.sessionId));
  await audit(db, actor, 'auth.logout', { type: actor.kind, id: actor.id });
}
