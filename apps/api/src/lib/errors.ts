/**
 * One error shape for every failure:
 *   { error: { code, message, fields? } }
 * `fields` maps a form field to its message so the web form can highlight it.
 */
export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export const badRequest = (message: string) => new HttpError(400, 'BAD_REQUEST', message);
export const unauthorized = (message = 'Your session has ended. Please sign in again.') =>
  new HttpError(401, 'UNAUTHENTICATED', message);
export const forbidden = (message = 'You do not have access to this.') =>
  new HttpError(403, 'FORBIDDEN', message);
export const notFound = (what: string) => new HttpError(404, 'NOT_FOUND', `${what} not found.`);
export const conflict = (message: string) => new HttpError(409, 'CONFLICT', message);
export const invalid = (
  fields: Record<string, string>,
  message = 'Please fix the highlighted fields.',
) => new HttpError(422, 'VALIDATION_FAILED', message, fields);
export const unprocessable = (message: string) => new HttpError(422, 'VALIDATION_FAILED', message);

type Issue = { path: PropertyKey[]; message: string };
type SafeParser<T> = {
  safeParse: (
    v: unknown,
  ) => { success: true; data: T } | { success: false; error: { issues: Issue[] } };
};

/** Validates input with a shared Zod schema; on failure throws a 422 with per-field messages. */
export function parse<T>(schema: SafeParser<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const fields: Record<string, string> = {};
  for (const i of r.error.issues) fields[String(i.path[0] ?? '')] ??= i.message;
  throw invalid(fields);
}
