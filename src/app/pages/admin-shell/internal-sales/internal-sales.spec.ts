import { parseCsv } from './internal-sales';
import { adminHome } from '../../../auth.service';

describe('internal sales', () => {
  it('reads campaign CSVs: quotes, escaped quotes, semicolons, BOM and CRLF', () => {
    expect(parseCsv('﻿Name,Phone\r\n"Doe, Jane",0101\r\n"He said ""hi""",+20\r\n')).toEqual([
      ['Name', 'Phone'],
      ['Doe, Jane', '0101'],
      ['He said "hi"', '+20'],
    ]);
    expect(parseCsv('Name;Phone\nA;1')).toEqual([
      ['Name', 'Phone'],
      ['A', '1'],
    ]);
  });
  it('sends each platform user to the first page their role opens', () => {
    expect(adminHome(['co.view', 'sales.leads'])).toBe('dashboard');
    expect(adminHome(['sales.leads', 'sales.pipeline', 'sales.calendar'])).toBe('sales-leads');
    expect(adminHome(['sales.calendar'])).toBe('sales-calendar');
    expect(adminHome(['sales.tasks'])).toBe('sales-tasks');
    expect(adminHome([])).toBe('notifications');
  });
});
