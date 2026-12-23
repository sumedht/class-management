/** "Forgot password" for the owner: a one-time link sent to the institute's mailbox. */
import { randomBytes } from 'node:crypto';
import { resetPasswordSchema } from '@kc/shared';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { schema, type Db } from '../db/client';
import { audit } from '../lib/audit';
import { hashSecret, revokeSessions, sha256 } from '../lib/auth';
import { HttpError, invalid, parse, unprocessable } from '../lib/errors';
import type { Mailer } from '../lib/mail';

const { passwordResets, staffUsers } = schema;

export const RESET_MINUTES = 30;
/** Stops someone filling the mailbox by pressing the button again and again. */
const MAX_PER_HOUR = 3;

type Log = { error: (o: unknown, msg?: string) => void };

/** Always gives the same answer, so it never reveals which usernames exist. */
export async function requestReset(
  db: Db,
  username: unknown,
  ctx: { mailer: Mailer | null; publicUrl: string; log: Log },
) {
  if (typeof username !== 'string' || !username.trim() || username.length > 100)
    throw invalid({ username: 'Enter your username' });
  if (!ctx.mailer)
    throw new HttpError(
      503,
      'MAIL_NOT_SET_UP',
      'Reset by email is not set up on this server yet. Contact the person who manages the server.',
    );
  const answer = { ok: true };
  const u = await db.query.staffUsers.findFirst({
    where: and(
      eq(staffUsers.username, username.trim().toLowerCase()),
      eq(staffUsers.role, 'owner'),
      isNull(staffUsers.disabledAt),
    ),
  });
  if (!u) return answer;

  const token = randomBytes(32).toString('base64url');
  const created = await db.transaction(async (tx) => {
    await tx.select().from(staffUsers).where(eq(staffUsers.id, u.id)).for('update');
    const recent = await tx.$count(
      passwordResets,
      and(
        eq(passwordResets.staffUserId, u.id),
        gt(passwordResets.createdAt, sql`now() - interval '1 hour'`),
      ),
    );
    if (recent >= MAX_PER_HOUR) return false;
    await tx.insert(passwordResets).values({
      staffUserId: u.id,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + RESET_MINUTES * 60_000),
    });
    await audit(tx, null, 'auth.reset_requested', { type: 'staff_user', id: u.id });
    return true;
  });
  if (created)
    // Not awaited: waiting for the mail server would show that the username exists.
    void ctx
      .mailer({
        subject: 'Reset your Kshirsagar Admin password',
        // The token is after "#", which browsers never send to a server or write to its logs.
        text: `Someone asked to reset the password for "${u.username}".\n\nOpen this link to choose a new password:\n${ctx.publicUrl}/reset-password#${token}\n\nThe link works once, for ${RESET_MINUTES} minutes. If you did not ask for this, ignore this email; your password stays the same.`,
      })
      .catch((e: unknown) => ctx.log.error(e, 'password reset email failed'));
  return answer;
}

export async function resetPassword(
  db: Db,
  input: unknown,
  ctx: { mailer: Mailer | null; log: Log },
) {
  const { token, password } = parse(resetPasswordSchema, input);
  const passwordHash = await hashSecret(password);
  const username = await db.transaction(async (tx) => {
    // Marking it used and checking it are one statement, so a link can never work twice.
    const [r] = await tx
      .update(passwordResets)
      .set({ usedAt: sql`now()` })
      .where(
        and(
          eq(passwordResets.tokenHash, sha256(token)),
          isNull(passwordResets.usedAt),
          gt(passwordResets.expiresAt, sql`now()`),
        ),
      )
      .returning({ staffUserId: passwordResets.staffUserId });
    const [u] = r
      ? await tx
          .update(staffUsers)
          .set({ passwordHash, mustChangePassword: false, failedLogins: 0, lockedUntil: null })
          .where(
            and(
              eq(staffUsers.id, r.staffUserId),
              eq(staffUsers.role, 'owner'),
              isNull(staffUsers.disabledAt),
            ),
          )
          .returning({ id: staffUsers.id, username: staffUsers.username })
      : [];
    if (!u) throw unprocessable('This link has expired or was already used. Ask for a new one.');
    // Older links stop working, and every device has to sign in again.
    await tx
      .update(passwordResets)
      .set({ usedAt: sql`now()` })
      .where(and(eq(passwordResets.staffUserId, u.id), isNull(passwordResets.usedAt)));
    await revokeSessions(tx, 'staff', u.id, 'password reset');
    await audit(tx, null, 'auth.password_reset', { type: 'staff_user', id: u.id });
    return u.username;
  });
  void ctx
    .mailer?.({
      subject: 'Your Kshirsagar Admin password was changed',
      text: `The password for "${username}" was just changed using a reset link, and every device was signed out.\n\nIf this was not you, reset the password again now.`,
    })
    .catch((e: unknown) => ctx.log.error(e, 'password changed email failed'));
  return { ok: true };
}
