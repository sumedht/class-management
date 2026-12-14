import { schema, type DbOrTx } from '../db/client';
import type { Actor } from './auth';

/** Append-only record of who did what. Called by every create, update, void and access change. */
export async function audit(
  db: DbOrTx,
  actor: Actor | null,
  action: string,
  entity: { type: string; id?: string | null },
  change: { before?: unknown; after?: unknown } = {},
) {
  await db.insert(schema.auditLogs).values({
    actorType: actor?.kind ?? 'system',
    actorId: actor?.id ?? null,
    sessionId: actor?.sessionId ?? null,
    action,
    entityType: entity.type,
    entityId: entity.id ?? null,
    before: change.before ?? null,
    after: change.after ?? null,
    ip: actor?.ip ?? null,
  });
}
