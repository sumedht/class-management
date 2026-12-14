/** The UI works in whole rupees; the database stores paise. Convert only at this boundary. */
export const toPaise = (rupees: number) => Math.round(rupees * 100);
export const toRupees = (paise: number) => Math.round(paise) / 100;

import type { PaymentMode } from '@kc/shared';
type DbMode = 'cash' | 'upi' | 'bank_transfer' | 'cheque';
const TO_DB: Record<PaymentMode, DbMode> = {
  Cash: 'cash',
  UPI: 'upi',
  'Bank Transfer': 'bank_transfer',
  Cheque: 'cheque',
};
const FROM_DB = Object.fromEntries(Object.entries(TO_DB).map(([k, v]) => [v, k])) as Record<
  DbMode,
  PaymentMode
>;
export const modeToDb = (m: PaymentMode) => TO_DB[m];
export const modeFromDb = (m: DbMode) => FROM_DB[m];
