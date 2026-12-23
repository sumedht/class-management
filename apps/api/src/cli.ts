/**
 * Admin commands for the server.
 *
 *   pnpm --filter @kc/api cli create-owner <username> "<Full name>"
 *     Creates an owner with a random password, printed once.
 *   pnpm --filter @kc/api cli reset-owner-password <username>
 *     Gives an owner a new random password and signs them out everywhere.
 *   pnpm --filter @kc/api cli add-batch "<Name>" "<Course>" <academic year> <roll prefix>
 *     Example: add-batch "11th Batch A" "JEE Foundation" 2026-27 KC11A
 */
import { randomBytes } from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { createDb, schema, type Db } from './db/client';
import { hashSecret } from './lib/auth';
import { audit } from './lib/audit';

const USAGE = `Commands:
  create-owner <username> "<Full name>"
  reset-owner-password <username>
  add-batch "<Name>" "<Course>" <academic year, e.g. 2026-27> <roll prefix, e.g. KC11A>`;

const { staffUsers, sessions, batches } = schema;

// 16 random characters.
const newPassword = () => randomBytes(12).toString('base64url');

async function createOwner(db: Db, username: string, name: string) {
  const user = username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(user))
    throw new Error('Username: 3-40 letters, digits, dot, dash or underscore.');
  const exists = await db.query.staffUsers.findFirst({ where: eq(staffUsers.username, user) });
  if (exists) throw new Error(`User "${user}" already exists.`);
  const password = newPassword();
  const [row] = await db
    .insert(staffUsers)
    .values({
      username: user,
      fullName: name,
      role: 'owner',
      title: 'Owner',
      passwordHash: await hashSecret(password),
    })
    .returning();
  await audit(db, null, 'staff.create_owner', { type: 'staff_user', id: row!.id });
  console.log(`Owner "${user}" created. Password (shown once): ${password}`);
}

async function resetOwnerPassword(db: Db, username: string) {
  const user = username.trim().toLowerCase();
  const owner = await db.query.staffUsers.findFirst({
    where: and(eq(staffUsers.username, user), eq(staffUsers.role, 'owner')),
  });
  if (!owner) throw new Error(`No owner called "${user}".`);
  const password = newPassword();
  const passwordHash = await hashSecret(password);
  await db.transaction(async (tx) => {
    await tx
      .update(staffUsers)
      .set({ passwordHash, failedLogins: 0, lockedUntil: null })
      .where(eq(staffUsers.id, owner.id));
    await tx
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(sessions.principalType, 'staff'),
          eq(sessions.principalId, owner.id),
          isNull(sessions.revokedAt),
        ),
      );
    await audit(tx, null, 'staff.reset_owner_password', { type: 'staff_user', id: owner.id });
  });
  console.log(`New password for "${user}" (shown once): ${password}`);
}

async function addBatch(
  db: Db,
  name: string,
  course: string,
  academicYear: string,
  prefix: string,
) {
  const rollPrefix = prefix.trim().toUpperCase();
  const [, from, to] = academicYear.match(/^(\d{4})-(\d{2})$/) ?? [];
  if (!from || (Number(from) + 1) % 100 !== Number(to))
    throw new Error('Academic year must look like 2026-27.');
  if (!/^[A-Z0-9]{2,12}$/.test(rollPrefix))
    throw new Error('Roll prefix: 2-12 letters and digits, for example KC11A.');
  // Roll numbers are unique across the institute, so two batches cannot share a prefix.
  const clash = await db.query.batches.findFirst({ where: eq(batches.rollPrefix, rollPrefix) });
  if (clash) throw new Error(`Roll prefix ${rollPrefix} is already used by "${clash.name}".`);
  const [row] = await db
    .insert(batches)
    .values({ name: name.trim(), course: course.trim(), academicYear, rollPrefix })
    .onConflictDoNothing()
    .returning();
  if (!row) throw new Error(`"${name}" already exists for ${academicYear}.`);
  await audit(db, null, 'batch.create', { type: 'batch', id: row.id });
  console.log(`Batch "${row.name}" added. Roll numbers start at ${rollPrefix}-001.`);
}

const [cmd, ...args] = process.argv.slice(2);
const run =
  cmd === 'create-owner' && args.length >= 2
    ? (db: Db) => createOwner(db, args[0]!, args.slice(1).join(' ').trim())
    : cmd === 'reset-owner-password' && args.length === 1
      ? (db: Db) => resetOwnerPassword(db, args[0]!)
      : cmd === 'add-batch' && args.length === 4 && args.every((a) => a.trim())
        ? (db: Db) => addBatch(db, args[0]!, args[1]!, args[2]!, args[3]!)
        : null;
if (!run) {
  console.error(USAGE);
  process.exit(1);
}

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');
const { db, client } = createDb(url, 1);
try {
  await run(db);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
} finally {
  await client.end();
}
