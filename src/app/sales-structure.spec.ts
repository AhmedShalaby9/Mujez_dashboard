import { TestBed } from '@angular/core/testing';
import { vi, afterEach } from 'vitest';
import { SalesStructure } from './pages/company-shell/team/sales-structure';
import { TeamApi } from './team-api.service';
import { draftFor, leaderNeedsTeam, placementFrom, type Hierarchy } from './sales-hierarchy';

const person = (userId: string, role: string, extra: object = {}) => ({
  userId,
  name: userId,
  status: 'active',
  roles: [role],
  teamId: null as string | null,
  directorUserId: null as string | null,
  ...extra,
});
const data: Hierarchy = {
  people: [
    person('head', 'head_of_sales'),
    person('dir', 'sales_director'),
    person('mgr', 'sales_manager', { directorUserId: 'dir' }),
    person('mgr2', 'sales_manager'),
    person('lead', 'team_leader', { teamId: 't1' }),
    person('ali', 'senior', { teamId: 't1' }),
    person('sara', 'expert'),
  ],
  teams: [
    { id: 't1', name: 'North', leadUserId: 'lead', managerUserId: 'mgr', version: 1 },
    { id: 't2', name: 'West', leadUserId: null, managerUserId: null, version: 1 },
  ],
};
afterEach(() => TestBed.resetTestingModule());
function setup(canManage = true) {
  const place = vi.fn(async (_id: string, _body: unknown) => ({ status: 'updated' }));
  TestBed.configureTestingModule({ providers: [{ provide: TeamApi, useValue: { place } }] });
  const f = TestBed.createComponent(SalesStructure);
  f.componentRef.setInput('data', data);
  f.componentRef.setInput('canManage', canManage);
  f.detectChanges();
  return { f, c: f.componentInstance, el: f.nativeElement as HTMLElement, place };
}

describe('sales structure map', () => {
  it('hangs managers and teams under their parents and lists what is not connected', () => {
    const { c, el } = setup();
    expect(c.directors()[0].managers.map((m) => m.person.userId)).toEqual(['mgr']);
    expect(c.directors()[0].managers[0].teams[0].members.map((p) => p.userId)).toEqual(['ali']);
    expect(c.freeManagers().map((m) => m.person.userId)).toEqual(['mgr2']);
    expect(c.freeTeams().map((t) => t.team.id)).toEqual(['t2']);
    expect(c.freePeople().map((p) => p.userId)).toEqual(['sara']);
    // 2 managers + 2 teams + 3 salespeople, one of each not connected.
    expect(c.coverage()).toEqual({ total: 7, loose: 3, percent: 57 });
    expect(el.textContent).toContain('North');
  });
  it('lights up one reporting line and dims the rest', () => {
    const { c } = setup();
    c.focus.set('ali');
    for (const id of ['head', 'dir', 'mgr', 't1', 'lead', 'ali']) expect(c.dim(id)).toBe(false);
    for (const id of ['mgr2', 't2', 'sara']) expect(c.dim(id)).toBe(true);
  });
  it('moves cards by saving the matching link', async () => {
    const { c, place } = setup();
    await c.move({ kind: 'team', id: 't2' }, 'mgr');
    expect(place).toHaveBeenLastCalledWith('mgr', { managedTeamIds: ['t1', 't2'] });
    await c.move({ kind: 'team', id: 't1' }, null);
    expect(place).toHaveBeenLastCalledWith('mgr', { managedTeamIds: [] });
    await c.move({ kind: 'manager', id: 'mgr2' }, 'dir');
    expect(place).toHaveBeenLastCalledWith('mgr2', { directorUserId: 'dir' });
    await c.move({ kind: 'person', id: 'sara' }, 't2');
    expect(place).toHaveBeenLastCalledWith('sara', { teamId: 't2' });
    place.mockClear();
    await c.move({ kind: 'person', id: 'ali' }, 't1');
    expect(place).not.toHaveBeenCalled();
  });
  it('edits a person in a side panel, and not at all without permission', () => {
    const view = setup(false);
    view.c.open(data.people[2]);
    expect(view.c.editing()).toBeNull();
    TestBed.resetTestingModule();
    const { c, f, el } = setup();
    c.open(data.people[2]);
    f.detectChanges();
    expect(el.querySelector('.drawer app-placement-fields')).not.toBeNull();
  });
});

describe('placement form payload', () => {
  const blank = draftFor(data, null);
  it('requires a team for a new Team Leader', () => {
    expect(leaderNeedsTeam(['team_leader'], blank, blank)).toBe(true);
    const chosen = { ...blank, leadMode: 'new' as const, newTeamName: ' East ' };
    expect(leaderNeedsTeam(['team_leader'], chosen, blank)).toBe(false);
    expect(placementFrom(['team_leader'], chosen, blank)).toEqual({ newTeamName: 'East' });
    const current = draftFor(data, 'lead');
    expect(leaderNeedsTeam(['team_leader'], current, current)).toBe(false);
    expect(placementFrom(['team_leader'], current, current)).toBeUndefined();
  });
  it('sends only changes that fit the roles', () => {
    const draft = { ...blank, teamId: 't1', managedTeamIds: ['t2'], managerUserIds: ['mgr'] };
    expect(placementFrom(['senior'], draft, blank)).toEqual({ teamId: 't1' });
    expect(placementFrom(['sales_manager'], draft, blank)).toEqual({ managedTeamIds: ['t2'] });
    expect(placementFrom(['sales_director'], draft, blank)).toEqual({ managerUserIds: ['mgr'] });
    expect(placementFrom(['hr_officer'], draft, blank)).toBeUndefined();
  });
});
