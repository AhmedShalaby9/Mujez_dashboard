import { auditChanges } from './pages/company-shell/audit-log/audit-format';

const adel = '78d846c3-74d0-4d87-8a4d-50d2f259525f';
const sara = '11111111-2222-3333-4444-555555555555';

describe('audit change lines', () => {
  it('names people and merges before/after pairs instead of showing JSON', () => {
    const changes = auditChanges(
      { before: null, after: { bulk: true, ownerBefore: adel, ownerAfter: sara } },
      { [adel]: 'Adel', [sara]: 'Sara' },
      'en',
    );
    expect(changes).toEqual([
      { label: 'Owner', from: 'Adel', to: 'Sara' },
      { label: 'Bulk change', to: 'Yes' },
    ]);
  });
  it('shows an unchanged pair once and shortens unknown ids', () => {
    const [owner, lead] = auditChanges(
      { before: null, after: { ownerBefore: adel, ownerAfter: adel, leadId: sara } },
      { [adel]: 'Adel' },
      'en',
    );
    expect(owner).toEqual({ label: 'Owner', to: 'Adel' });
    expect(lead).toEqual({ label: 'Lead', to: 'Record 11111111' });
  });
  it('formats statuses, localized names and old to new values, hiding bookkeeping', () => {
    const changes = auditChanges(
      {
        before: { brokerageStatus: 'call_back', version: 1, name: { en: 'A', ar: 'أ' } },
        after: { brokerageStatus: 'closed_deal', version: 2, name: { en: 'B', ar: 'ب' } },
      },
      {},
      'ar',
    );
    expect(changes).toEqual([
      { label: 'حالة العميل', from: 'إعادة اتصال', to: 'صفقة مغلقة' },
      { label: 'الاسم', from: 'أ', to: 'ب' },
    ]);
  });
});
