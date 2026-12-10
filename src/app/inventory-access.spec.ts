import { describe, expect, it } from 'vitest';
import { inventoryAccess } from './auth.service';

const user = (x: Record<string, unknown>) => ({ permissions: [], ...x }) as never;

describe('Inventory section access', () => {
  it('is for the company admin and Sales Admins only', () => {
    expect(inventoryAccess(user({ pool: 'company_admin', role: 'company_owner' }))).toBe(true);
    expect(inventoryAccess(user({ pool: 'company_user', role: 'sales_admin' }))).toBe(true);
    expect(
      inventoryAccess(
        user({ pool: 'company_user', role: 'agent', roles: ['agent', 'sales_admin'] }),
      ),
    ).toBe(true);
    for (const role of ['agent', 'team_leader', 'sales_manager', 'sales_director', 'head_of_sales'])
      expect(inventoryAccess(user({ pool: 'company_user', role }))).toBe(false);
    expect(inventoryAccess(null)).toBe(false);
  });
});
