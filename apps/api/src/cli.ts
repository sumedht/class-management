/**
 * Admin commands for a fresh server.
 *
 *   pnpm --filter @kc/api cli create-owner <username> "<Full name>"
 *     Creates the first owner with a random temporary password, printed once.
 */
import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createDb, schema } from './db/client';
import { hashSecret } from './lib/auth';
import { audit } from './lib/audit';

const [cmd, username, ...nameParts] = process.argv.slice(2);
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');

if (cmd !== 'create-owner' || !username || !nameParts.length) {
  console.error('Usage: pnpm --filter @kc/api cli create-owner <username> "<Full name>"');
  process.exit(1);
}

const { db, client } = createDb(url, 1);
try {
  const name = nameParts.join(' ').trim();
  const user = username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(user))
    throw new Error('Username: 3-40 letters, digits, dot, dash or underscore.');
  const exists = await db.query.staffUsers.findFirst({
    where: eq(schema.staffUsers.username, user),
  });
  if (exists) throw new Error(`User "${user}" already exists.`);
  // 16 random characters; the owner should change it after first sign-in.
  const password = randomBytes(12).toString('base64url');
  const [row] = await db
    .insert(schema.staffUsers)
    .values({
      username: user,
      fullName: name,
      role: 'owner',
      title: 'Owner',
      passwordHash: await hashSecret(password),
    })
    .returning();
  await audit(db, null, 'staff.create_owner', { type: 'staff_user', id: row!.id });
  console.log(`Owner "${user}" created. Temporary password (shown once): ${password}`);
} finally {
  await client.end();
}
