import { describe, expect, it } from 'vitest';
import { financeNoteText } from './brokerage-deals-api.service';

const en = (e: string) => e;
const ar = (_: string, a: string) => a;
describe('brokerage finance notes', () => {
  it('explains each reason in both languages', () => {
    expect(financeNoteText('no_developer_agreement', en)).toContain(
      'no active commission agreement',
    );
    expect(financeNoteText('finance_not_setup', ar)).toContain('المالية غير مُعدّة');
    expect(financeNoteText('posting_failed: period is closed', en)).toBe(
      'Not booked in Finance: period is closed',
    );
    expect(financeNoteText('reversal_failed: boom', en)).toBe(
      'Finance could not be reversed: boom',
    );
  });
});
