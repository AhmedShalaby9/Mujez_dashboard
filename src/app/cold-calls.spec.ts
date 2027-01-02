import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ColdCalls } from './pages/company-shell/cold-calls/cold-calls';
import { AuthService } from './auth.service';
import { CompanyUiState } from './pages/company-shell/company-ui-state';
import { RUNTIME_CONFIG } from './runtime-config';
afterEach(() => TestBed.resetTestingModule());
async function setup(manage = true, tasks = false) {
  const importJob = { id: 'job-1', fileName: 'contacts.csv', status: 'queued', progress: 0 };
  let importQueued = false;
  const request = vi.fn(async (path: string, body?: any): Promise<any> => {
    if (path.includes('/columns'))
      return {
        columns: [
          { index: 1, label: 'name' },
          { index: 2, label: 'phone' },
        ],
        sample: [['Old contact', '+12025550199']],
        totalRows: 1,
      };
    if (path.includes('/preview'))
      return {
        valid: 1,
        duplicates: 1,
        rejected: 1,
        errors: [],
        sample: [{ row: 2, name: 'Old contact', phone: '+12025550199' }],
      };
    if (path.endsWith('/import-jobs')) {
      if (body) {
        importQueued = true;
        return importJob;
      }
      return {
        items: importQueued
          ? [
              {
                ...importJob,
                status: 'completed',
                progress: 100,
                result: { imported: 1, duplicates: 1, rejected: 1, errors: [] },
              },
            ]
          : [],
      };
    }
    if (path.includes('/pipeline-status')) return { id: 'cold-1', pipelineStatus: 'potential' };
    if (path.includes('options'))
      return {
        scope: 'team',
        canImport: manage,
        canAssign: manage,
        owners: [{ id: 'self', name: 'Sales' }],
      };
    if (path.includes('/history'))
      return {
        item: { id: 'cold-1', name: 'Old contact', phone: '+12025550199', version: 2 },
        history: [],
        total: 0,
      };
    if (path.startsWith('/api/v1/tasks?'))
      return {
        items: [
          {
            id: 't2',
            title: { en: 'Send the brochure', ar: 'إرسال الكتيب' },
            dueDate: '2026-12-22',
            status: 'open',
            assignee: { id: 'self', name: 'Sales' },
          },
          {
            id: 't1',
            title: { en: 'Call back after 5', ar: 'معاودة بعد 5' },
            dueDate: '2026-12-20',
            status: 'open',
            assignee: { id: 'self', name: 'Sales' },
          },
        ],
        total: 2,
      };
    if (/\/(calls|notes|follow-up|assign|distribute|revoke)$/.test(path)) return { version: 3 };
    return {
      items: [
        {
          id: 'cold-1',
          name: 'Old contact',
          phone: '+12025550199',
          owner: 'Sales',
          version: 0,
          canMarkPotential: true,
        },
      ],
      total: 1,
    };
  });
  TestBed.configureTestingModule({
    imports: [ColdCalls],
    providers: [
      provideRouter([]),
      {
        provide: AuthService,
        useValue: {
          request,
          user: () => ({
            permissions: [
              ...(manage ? ['leads.read', 'leads.manage'] : ['leads.read']),
              ...(tasks ? ['tasks.read', 'tasks.manage'] : []),
            ],
          }),
        },
      },
      { provide: CompanyUiState, useValue: { lang: signal('en') } },
      { provide: RUNTIME_CONFIG, useValue: { apiUrl: 'https://api.example.test' } },
    ],
  });
  const f = TestBed.createComponent(ColdCalls);
  await f.whenStable();
  f.detectChanges();
  return { f, c: f.componentInstance, request };
}
describe('Cold calls', () => {
  it('renders persisted contacts and keeps importing separate from CRM lead creation', async () => {
    const { f, c, request } = await setup();
    expect(f.nativeElement.textContent).toContain('Old contact');
    // The list asks for 100 per request (the API's maximum).
    expect(
      request.mock.calls.some(
        ([p]) => p.startsWith('/api/v1/cold-calls?') && p.includes('limit=100'),
      ),
    ).toBe(true);
    await c.openImport();
    await c.fileChanged({
      target: { files: [new File(['name,phone\nOld contact,+12025550199'], 'contacts.csv')] },
    } as any);
    expect(c.importStep()).toBe(2);
    expect(c.nameColumn).toBe('1');
    expect(c.phoneColumn).toBe('2');
    // The upload cannot continue until its source is named.
    c.confirmMapping();
    expect(c.importStep()).toBe(2);
    c.source = ' Exhibition 2026 ';
    c.confirmMapping();
    expect(c.importStep()).toBe(3);
    await c.upload();
    expect(c.preview().valid).toBe(1);
    expect(
      request.mock.calls.some(
        ([p, body]) => p.endsWith('/import-jobs') && body instanceof FormData,
      ),
    ).toBe(false);
    await c.upload(true);
    expect(c.importJobs()[0].status).toBe('queued');
    expect(c.uploading()).toBe(false);
    await c.refreshImportJobs();
    f.detectChanges();
    expect(c.importJobs()[0].result?.imported).toBe(1);
    expect(f.nativeElement.textContent).toContain('Imported 1');
    expect(request.mock.calls.some(([p]) => p === '/api/v1/leads')).toBe(false);
    const form = request.mock.calls.find(
      ([p, body]) => p.endsWith('/import-jobs') && body instanceof FormData,
    )![1] as FormData;
    expect(form.get('requestId')).toBeTruthy();
    expect(JSON.parse(form.get('sheets') as string)).toEqual([
      { sheet: 1, nameColumn: 1, phoneColumn: 2 },
    ]);
    expect(form.get('source')).toBe('Exhibition 2026');
  });
  it('a workbook with several sheets: choose the sheets, map each one, within 6,000 rows', async () => {
    const { f, c, request } = await setup();
    const base = request.getMockImplementation()!;
    request.mockImplementation(async (path: string, body?: any) =>
      path.includes('/columns')
        ? {
            maxRows: 6000,
            sheets: [
              {
                index: 1,
                name: 'October',
                columns: [
                  { index: 1, label: 'name' },
                  { index: 2, label: 'phone' },
                  { index: 3, label: 'project' },
                ],
                sample: [['Mona', '01070000001', 'Mivida']],
                totalRows: 2500,
                usable: true,
              },
              {
                index: 2,
                name: 'November',
                columns: [
                  { index: 1, label: 'mobile' },
                  { index: 2, label: 'client' },
                ],
                sample: [['01070000003', 'Nour']],
                totalRows: 3000,
                usable: true,
              },
              {
                index: 3,
                name: 'December',
                columns: [
                  { index: 1, label: 'a' },
                  { index: 2, label: 'b' },
                ],
                sample: [['x', 'y']],
                totalRows: 1000,
                usable: true,
              },
              { index: 4, name: 'Notes', columns: [], sample: [], totalRows: 1, usable: false },
            ],
          }
        : base(path, body),
    );
    await c.openImport();
    await c.fileChanged({ target: { files: [new File(['x'], 'months.xlsx')] } } as any);
    f.detectChanges();
    expect(c.importStep()).toBe(2);
    expect(f.nativeElement.textContent).toContain('Sheets to import');
    expect(f.nativeElement.textContent).toContain('November');
    // With several sheets nothing is chosen until the user picks.
    expect(c.chosenSheets().length).toBe(0);
    c.source = 'Months';
    expect(c.canContinue()).toBe(false);

    c.toggleSheet(1, true);
    c.toggleSheet(2, true);
    // Columns are guessed per sheet from its own headers.
    c.sheetIndex.set(1);
    expect([c.nameColumn, c.phoneColumn, c.projectColumn]).toEqual(['1', '2', '3']);
    c.sheetIndex.set(2);
    expect([c.nameColumn, c.phoneColumn]).toEqual(['2', '1']);
    expect(c.chosenRows()).toBe(5500);
    expect(c.canContinue()).toBe(true);

    // A third sheet goes over 6,000 rows and has no recognisable headers.
    c.toggleSheet(3, true);
    f.detectChanges();
    expect(c.chosenRows()).toBe(6500);
    expect(c.canContinue()).toBe(false);
    expect(f.nativeElement.textContent).toContain('more than 6,000 rows');
    expect(c.unmappedSheets().map((s) => s.name)).toEqual(['December']);
    c.toggleSheet(3, false);
    expect(c.canContinue()).toBe(true);

    c.confirmMapping();
    await c.upload(true);
    const form = request.mock.calls.find(
      ([p, body]) => p.endsWith('/import-jobs') && body instanceof FormData,
    )![1] as FormData;
    expect(JSON.parse(form.get('sheets') as string)).toEqual([
      { sheet: 1, nameColumn: 1, phoneColumn: 2, projectColumn: 3 },
      { sheet: 2, nameColumn: 2, phoneColumn: 1 },
    ]);
  });
  it('marks a cold call as potential on the pipeline with a versioned request, never creating a lead', async () => {
    const { c, request } = await setup();
    c.markPotential(c.rows()[0]);
    await c.confirmPotential();
    expect(request.mock.calls.some(([p]) => p === '/api/v1/leads')).toBe(false);
    expect(request.mock.calls.find(([p]) => p.includes('/pipeline-status'))![1]).toMatchObject({
      version: 0,
      status: 'potential',
    });
  });
  it('asks for a comment before Potential when the company requires one, and sends it', async () => {
    const { f, c, request } = await setup();
    c.options.update((o: any) => ({
      ...o,
      settings: { potentialCommentRequired: true, version: 1 },
    }));
    c.markPotential(c.rows()[0]);
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Why is this contact potential? *');
    await c.confirmPotential();
    expect(c.potentialError()).toContain('Write why');
    expect(request.mock.calls.some(([p]) => p.includes('/pipeline-status'))).toBe(false);
    c.potentialComment = '  Wants a villa in Zayed  ';
    await c.confirmPotential();
    expect(request.mock.calls.find(([p]) => p.includes('/pipeline-status'))![1]).toMatchObject({
      status: 'potential',
      comment: 'Wants a villa in Zayed',
    });
    expect(c.potentialFor()).toBeNull();
  });
  it('keeps read-only access free of import and pipeline-placement controls', async () => {
    const { f, c } = await setup(false);
    c.rowMenu.set(c.rows()[0].id);
    f.detectChanges();
    expect(f.nativeElement.querySelector('.cc-rmenu')).toBeTruthy();
    const labels = [...f.nativeElement.querySelectorAll('button')].map((b: any) => b.textContent);
    expect(labels.some((x) => x.includes('Import file'))).toBe(false);
    expect(labels.some((x) => x.includes('Mark as potential'))).toBe(false);
  });
  it('offers uploading only when the server allows it', async () => {
    const { f, c } = await setup();
    const labels = () =>
      [...f.nativeElement.querySelectorAll('button')].map((b: any) => b.textContent);
    expect(labels().some((x) => x.includes('Import file'))).toBe(true);
    c.options.set({ scope: 'own', canAssign: false, canImport: false });
    f.detectChanges();
    expect(labels().some((x) => x.includes('Import file'))).toBe(false);
    expect(labels().some((x) => x.includes('Excel template'))).toBe(false);
    // Mark as potential lives in the row's ⋯ menu.
    c.rowMenu.set(c.rows()[0].id);
    f.detectChanges();
    expect(labels().some((x) => x.includes('Mark as potential'))).toBe(true);
  });
});

describe('Cold call follow-ups and team assignment', () => {
  it('filters callbacks and submits versioned Cairo appointment and notes', async () => {
    const { c, request } = await setup();
    c.setCallback('due');
    await c.load();
    expect(request.mock.calls.some(([p]) => p.includes('callback=due'))).toBe(true);
    await c.openDetail(c.rows()[0]);
    c.callOutcome = 'callback';
    await c.saveActivity();
    expect(request.mock.calls.some(([p]) => p.endsWith('/calls'))).toBe(false);
    c.followUpAt = '2027-02-01T10:30';
    c.notes = ' Call after work ';
    await c.saveActivity();
    expect(request.mock.calls.find(([p]) => p.endsWith('/calls'))![1]).toMatchObject({
      version: 2,
      outcome: 'callback',
      notes: 'Call after work',
      followUpAt: '2027-02-01T10:30',
    });
    c.setActivityMode('follow_up');
    await c.saveActivity(true);
    expect(request.mock.calls.find(([p]) => p.endsWith('/follow-up'))![1]).toMatchObject({
      followUpAt: null,
    });
  });
  it('shows the actions bar for a selection and opens its actions', async () => {
    const { f, c, request } = await setup();
    await vi.waitFor(() => expect(c.options().canAssign).toBe(true));
    expect(f.nativeElement.querySelector('.bulk-bar')).toBeNull();
    c.toggleSelected('cold-1', true);
    f.detectChanges();
    const bar = () => f.nativeElement.querySelector('.bulk-bar');
    for (const label of ['1 selected', 'Assign agent', 'Send WhatsApp', 'Copy rows'])
      expect(bar().textContent).toContain(label);
    // Distribution and revoking belong to managers only.
    expect(bar().textContent).not.toContain('Revoke');
    c.options.update((o) => ({ ...o, canDistribute: true }));
    f.detectChanges();
    expect(bar().textContent).toContain('Revoke');
    c.whatsappMessage = ' Hello ';
    expect(c.whatsappLink(c.selectedRows()[0])).toBe('https://wa.me/12025550199?text=Hello');
    c.bulkAssign();
    f.detectChanges();
    expect(f.nativeElement.querySelector('[role="dialog"]').textContent).toContain(
      'Assign cold calls',
    );
    c.clearSelection();
    f.detectChanges();
    expect(bar()).toBeNull();
    expect(f.nativeElement.querySelector('[role="dialog"]')).toBeNull();
  });
  it('distributes a source to an agent or a team for one day by default', async () => {
    const { f, c, request } = await setup();
    await c.openDistribute();
    c.options.set({
      scope: 'company',
      canAssign: true,
      canDistribute: true,
      distributable: [{ source: 'Expo', available: 3 }],
      teams: [{ id: 'team-1', name: 'A', leadName: 'Lead' }],
    });
    f.detectChanges();
    expect(f.nativeElement.querySelector('[role="dialog"]').textContent).toContain('Expo (3)');
    expect(c.distributeDays).toBe(1);
    expect(c.canDistributeNow()).toBe(false);
    await c.distribute();
    expect(request.mock.calls.some(([p]) => p.endsWith('/distribute'))).toBe(false);
    c.distributeSource = 'Expo';
    c.distributeTarget = 'team';
    c.distributeTeam = 'team-1';
    c.distributeOwner = 'ignored';
    await c.distribute();
    const body = request.mock.calls.find(([p]) => p.endsWith('/distribute'))![1];
    expect(body).toMatchObject({ source: 'Expo', teamId: 'team-1', days: 1 });
    expect(body).not.toHaveProperty('ownerId');
    expect(c.distributeOpen()).toBe(false);
  });
  it('revokes assigned contacts with their versions', async () => {
    const { c, request } = await setup();
    await c.revoke([
      { id: 'a', version: 2, ownerId: 'self' },
      { id: 'b', version: 0, ownerId: null },
    ]);
    expect(request.mock.calls.find(([p]) => p.endsWith('/revoke'))![1]).toMatchObject({
      items: [{ id: 'a', version: 2 }],
    });
  });
  it('has one comment box: Comment mode saves a note, with no second composer', async () => {
    const { f, c, request } = await setup();
    await c.openDetail(c.rows()[0]);
    f.detectChanges();
    const panel = f.nativeElement.querySelector('.cold-drawer');
    // The composer is docked closed; opening it shows the one comment box.
    expect(panel.querySelectorAll('textarea').length).toBe(0);
    panel.querySelector('.cp-cbar').click();
    f.detectChanges();
    expect(panel.querySelectorAll('textarea').length).toBe(1);
    expect(panel.querySelector('.composer')).toBeNull();
    c.setActivityMode('comment');
    c.notes = '  Asked for the brochure  ';
    await c.saveActivity();
    const call = request.mock.calls.find(([path]) => path.endsWith('/notes'));
    expect(call?.[1]).toMatchObject({ version: 2, notes: 'Asked for the brochure' });
    expect(c.notes).toBe('');
  });
  it('a contact on the pipeline opens straight in Comment mode', async () => {
    const { c, request } = await setup();
    request.mockImplementationOnce(async () => ({
      item: {
        id: 'cold-1',
        name: 'Old contact',
        phone: '+1',
        version: 2,
        pipelineStatus: 'potential',
      },
      history: [],
      total: 0,
    }));
    await c.openDetail(c.rows()[0]);
    expect(c.activityMode).toBe('comment');
  });
  it('opens a side panel from the row but not from its controls, and closes it', async () => {
    const { f, c, request } = await setup();
    await vi.waitFor(() => expect(c.options().canAssign).toBe(true));
    f.detectChanges();
    const history = () => request.mock.calls.filter(([p]) => p.includes('/history')).length;
    const panel = () => f.nativeElement.querySelector('.cold-drawer');
    f.nativeElement.querySelector('tbody input[type="checkbox"]').click();
    expect(history()).toBe(0);
    f.nativeElement.querySelector('tbody tr.row td:nth-child(2)').click();
    await vi.waitFor(() => expect(c.detail()).toBeTruthy());
    f.detectChanges();
    expect(history()).toBe(1);
    expect(panel().textContent).toContain('Old contact');
    expect(panel().getAttribute('aria-modal')).toBe('true');
    c.closeOnEscape();
    f.detectChanges();
    expect(panel()).toBeNull();
  });
  it('panel uses the list row for owner and Mark as potential (the history item lacks them)', async () => {
    const { f, c } = await setup();
    c.rows.set([{ ...c.rows()[0], owner: 'Salma Fathy', ownerId: 'self', canMarkPotential: true }]);
    await c.openDetail(c.rows()[0]);
    f.detectChanges();
    const panel = f.nativeElement.querySelector('.cold-drawer');
    expect(panel.querySelector('.cp-dl').textContent).toContain('Salma Fathy');
    expect(panel.querySelector('.cp-acts').textContent).toContain('Mark as potential');
  });
  it('shows the next step and links to its tasks, like a lead', async () => {
    const { f, c, request } = await setup(true, true);
    await c.openDetail(c.rows()[0]);
    await vi.waitFor(() => expect(c.coldTaskTotal()).toBe(2));
    expect(request.mock.calls.some(([p]) => p.includes('/api/v1/tasks?coldCallId=cold-1'))).toBe(
      true,
    );
    f.detectChanges();
    const box = f.nativeElement.querySelector('.next-step');
    expect(box.textContent).toContain('Call back after 5');
    expect(box.textContent).toContain('Linked tasks (2)');
    const links = [...box.querySelectorAll('a')].map((a: any) => a.getAttribute('href'));
    expect(links).toEqual([
      '/company/tasks?coldCallId=cold-1',
      '/company/tasks?coldCallId=cold-1&new=1',
    ]);
  });
  it('hides the next step without task access', async () => {
    const { f, c, request } = await setup();
    await c.openDetail(c.rows()[0]);
    f.detectChanges();
    expect(f.nativeElement.querySelector('.next-step')).toBeNull();
    expect(request.mock.calls.some(([p]) => p.includes('/api/v1/tasks?'))).toBe(false);
  });
  it('adds comments from the panel like Leads and shows the latest one', async () => {
    const { f, c, request } = await setup();
    await c.openDetail(c.rows()[0]);
    c.detail.update((d: any) => ({
      ...d,
      history: [
        { id: 'h1', kind: 'note', notes: 'Prefers Zayed', createdAt: '2026-11-29T09:00:00Z' },
      ],
      total: 1,
    }));
    f.detectChanges();
    const panel = f.nativeElement.querySelector('.cold-drawer');
    expect(panel.querySelector('.latest-comment').textContent).toContain('Prefers Zayed');
    expect(panel.textContent).not.toContain('Add note');
    expect(panel.querySelector('.pagination')).toBeNull();
    await c.addComment();
    expect(request.mock.calls.some(([p]) => p.endsWith('/notes'))).toBe(false);
    c.comment = '  Call after Friday  ';
    await c.addComment();
    expect(request.mock.calls.find(([p]) => p.endsWith('/notes'))![1]).toMatchObject({
      version: 2,
      notes: 'Call after Friday',
    });
    expect(c.comment).toBe('');
  });
  it('loads older activity while scrolling, once per page and without duplicates', async () => {
    const { c, request } = await setup();
    await c.openDetail(c.rows()[0]);
    const entry = (id: string) => ({ id, kind: 'note', notes: id });
    c.detail.update((d: any) => ({ ...d, history: [entry('a'), entry('b')], total: 3 }));
    request.mockImplementation(async () => ({ history: [entry('b'), entry('c')], total: 3 }));
    const pages = () => request.mock.calls.filter(([p]) => p.includes('page=2')).length;
    const scroll = (scrollTop: number) =>
      c.historyScrolled({
        target: { scrollHeight: 1000, clientHeight: 400, scrollTop },
      } as unknown as Event);
    scroll(0);
    expect(pages()).toBe(0);
    scroll(560);
    scroll(580);
    await vi.waitFor(() => expect(c.detail().history.length).toBe(3));
    expect(c.detail().history.map((x: any) => x.id)).toEqual(['a', 'b', 'c']);
    expect(pages()).toBe(1);
    scroll(600);
    expect(request.mock.calls.filter(([p]) => p.includes('page=3')).length).toBe(0);
  });
  it('assigns selected records with their current versions and preserves history', async () => {
    const { c, request } = await setup();
    c.toggleSelected('cold-1', true);
    c.openAssignment();
    c.assignOwner = 'self';
    await c.assign();
    expect(request.mock.calls.find(([p]) => p.endsWith('/assign'))![1]).toMatchObject({
      ownerId: 'self',
      items: [{ id: 'cold-1', version: 0 }],
    });
    expect(c.notice()).toContain('history are preserved');
  });
});

describe('Cold calls that go back to their manager', () => {
  it('closes the sidebar when Not interested sends the contact back, and filters returned ones', async () => {
    const { f, c, request } = await setup();
    request.mockImplementation(async (path: string): Promise<any> => {
      if (path.endsWith('/calls')) return { id: 'cold-1', version: 4, returned: true };
      if (path.includes('/history'))
        return {
          item: { id: 'cold-1', name: 'Old contact', phone: '+12025550199', version: 2 },
          history: [
            { id: 'a2', kind: 'assigned', details: {}, createdAt: '2026-12-13T10:00:00Z' },
            {
              id: 'a1',
              kind: 'unassigned',
              details: {
                reason: 'not_interested',
                previousOwnerName: 'Sales',
                returnedToName: 'Admin',
              },
              createdAt: '2026-12-12T10:00:00Z',
              previous: true,
            },
          ],
          total: 2,
        };
      if (path.includes('options')) return { scope: 'company', canAssign: true, owners: [] };
      return { items: [], total: 0 };
    });
    await c.openDetail({ id: 'cold-1' } as any);
    c.panelTab.set('activity');
    f.detectChanges();
    const text = f.nativeElement.textContent;
    expect(text).toContain('Before it came back');
    expect(text).toContain('Not interested');
    expect(text).toContain('→ Admin');
    c.setActivityMode('call');
    c.callOutcome = 'not_interested';
    await c.saveActivity();
    expect(c.detail()).toBeNull();
    expect(c.notice()).toContain('went back to the manager');
    c.filterOwner = 'returned';
    await c.load();
    expect(request.mock.calls.some(([p]) => p.includes('assignment=returned'))).toBe(true);
  });
});

describe('Pulling cold calls from the Team Leader', () => {
  it('shows the pull bar with what is waiting, pulls, and explains when it has to wait', async () => {
    const { f, c, request } = await setup();
    let state: any = {
      enabled: true,
      batchSize: 40,
      leader: { id: 'lead', name: 'Ali Ayman' },
      available: 25,
      lastBatch: 0,
      pending: 0,
      canPull: true,
      reason: null,
    };
    request.mockImplementation(async (path: string, body?: any): Promise<any> => {
      if (path.endsWith('/cold-calls/pull') && body) {
        state = {
          ...state,
          available: 0,
          lastBatch: 25,
          pending: 25,
          canPull: false,
          reason: 'finish_batch',
        };
        return { pulled: 25, leader: 'Ali Ayman' };
      }
      if (path.endsWith('/cold-calls/pull')) return state;
      if (path.includes('options')) return { scope: 'own', canAssign: false, owners: [] };
      return { items: [], total: 0 };
    });
    await c.load();
    f.detectChanges();
    const bar = () => f.nativeElement.querySelector('.pull-bar');
    const text = () => bar().textContent.replace(/\s+/g, ' ');
    expect(text()).toContain('25 waiting with Ali Ayman');
    expect(text()).toContain('Pull 25 cold calls');
    await c.pull();
    expect(
      request.mock.calls.some(([p, b]) => p.endsWith('/cold-calls/pull') && b?.requestId),
    ).toBe(true);
    expect(c.notice()).toContain('Pulled 25 cold calls from Ali Ayman');
    f.detectChanges();
    expect(text()).toContain('25 of 25 not called yet');
    // Waiting: the bar explains why and offers no Pull button.
    expect(bar().getAttribute('data-wait')).toBe('true');
    expect(bar().querySelector('button')).toBeNull();
  });
  it('hides the pull bar when the company does not pull', async () => {
    const { f, c, request } = await setup();
    request.mockImplementation(async (path: string): Promise<any> => {
      if (path.endsWith('/cold-calls/pull')) return { enabled: false, leader: null, reason: 'off' };
      return { items: [], total: 0 };
    });
    await c.load();
    f.detectChanges();
    expect(f.nativeElement.querySelector('.pull-bar')).toBeNull();
  });
});

describe('Cold calls list v2', () => {
  it('filters from the bar: owner popover, chips and clear', async () => {
    const { f, c, request } = await setup();
    await vi.waitFor(() => expect(c.options().canAssign).toBe(true));
    c.options.update((o) => ({ ...o, canDistribute: true }));
    f.detectChanges();
    const btn = (label: string) =>
      [...f.nativeElement.querySelectorAll('button')].find((b: any) => b.textContent.includes(label)) as HTMLButtonElement;
    btn('All permitted owners').click();
    f.detectChanges();
    expect(c.pop()).toBe('owner');
    btn('Unassigned').click();
    await vi.waitFor(() =>
      expect(request.mock.calls.some(([p]) => p.startsWith('/api/v1/cold-calls?') && p.includes('assignment=unassigned'))).toBe(true),
    );
    f.detectChanges();
    expect(c.pop()).toBeNull();
    expect(f.nativeElement.querySelector('.cc-active').textContent).toContain('Owner: Unassigned');
    c.setStatus('closed');
    f.detectChanges();
    expect(c.activeChips().map((x) => x.key)).toEqual(['owner', 'status']);
    btn('Clear filters').click();
    expect(c.filterOwner).toBe('');
    expect(c.status).toBe('open');
    f.detectChanges();
    expect(f.nativeElement.querySelector('.cc-active')).toBeNull();
  });
  it('row ⋯ menu follows the same rules as before', async () => {
    const { c } = await setup();
    await vi.waitFor(() => expect(c.options().canAssign).toBe(true));
    c.options.update((o) => ({ ...o, canDistribute: true }));
    const open = { id: 'a', ownerId: 'u1', canMarkPotential: true };
    expect(c.rowMenuItems(open)).toEqual(['history', 'potential', 'assign', 'revoke']);
    expect(c.rowMenuItems({ id: 'b', leadId: 'l1', canOpenLead: true })).toEqual(['history', 'lead']);
    expect(c.rowMenuItems({ id: 'c', pipelineStatus: 'potential', ownerId: 'u1' })).toEqual(['history', 'pipeline']);
  });
  it('labels callbacks in Cairo time: today, overdue, due now', async () => {
    const { c } = await setup();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-06T10:00:00Z')); // Wed 12:00 Cairo
    expect(c.nextLabel('2027-01-06T13:00:00Z')).toBe('Today, 15:00');
    expect(c.nextLabel('2027-01-07T07:00:00Z')).toBe('Tomorrow, 09:00');
    expect(c.nextLabel('2027-01-04T07:00:00Z')).toBe('Mon, 09:00');
    expect(c.nextLabel('2027-01-25T07:00:00Z')).toBe('Mon 25 Jan, 09:00');
    expect(c.dueLabel('2027-01-05T07:00:00Z')).toBe('Overdue');
    expect(c.dueLabel('2027-01-06T08:00:00Z')).toBe('Due now');
    vi.useRealTimers();
  });
  it('queues the import from the dialog without requiring a preview', async () => {
    const { f, c } = await setup();
    await c.openImport();
    f.detectChanges();
    expect(f.nativeElement.querySelector('[role="dialog"]').textContent).toContain('Import cold calls');
    await c.fileChanged({ target: { files: [new File(['x'], 'old.xlsx')] } } as any);
    c.source = 'Expo';
    c.confirmMapping();
    f.detectChanges();
    const submit = Array.from<HTMLButtonElement>(
      f.nativeElement.querySelectorAll('[role="dialog"] button'),
    ).find((button) => button.textContent?.trim() === 'Start background import')!;
    expect(submit.disabled).toBe(false);
    submit.click();
    await f.whenStable();
    f.detectChanges();
    expect(f.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    expect(f.nativeElement.querySelector('.import-jobs').textContent).toContain('Queued');
  });
});
