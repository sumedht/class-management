/** Small shared rules used by the forms. */
import { describe, expect, it } from 'vitest';
import { REMINDERS_ENABLED, isoDate, nextRollNo } from '@kc/shared';

describe('next roll number', () => {
  it.each([
    ['KC11A', [], 'KC11A-001'],
    ['KC11A', ['KC11A-001', 'KC11A-011', 'KC11A-003'], 'KC11A-012'],
    ['kc11a', ['kc11a-009'], 'KC11A-010'],
    // Another batch, or a number typed another way, does not count.
    ['KC1', ['KC11A-050', 'KC1-X7', 'KC1-002'], 'KC1-003'],
    ['KC1', ['KC1-999'], 'KC1-1000'],
  ])('%s after %j is %s', (prefix, used, next) => expect(nextRollNo(prefix, used)).toBe(next));
});

it('accepts only real dates in sensible years', () => {
  expect(isoDate.safeParse('2028-02-29').success).toBe(true);
  for (const d of ['2027-02-29', '2026-13-01', '0026-01-01', '2026-1-1', ''])
    expect(isoDate.safeParse(d).success).toBe(false);
});

it('keeps WhatsApp reminders off until the owner asks for them', () => {
  expect(REMINDERS_ENABLED).toBe(false);
});
