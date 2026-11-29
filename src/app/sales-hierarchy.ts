/** The brokerage sales hierarchy: Head of Sales, Sales Directors, Sales
 * Managers, teams (each with a Team Leader) and their salespeople. */
export interface HierarchyPerson {
  userId: string;
  name: string;
  status: string;
  roles: string[];
  teamId: string | null;
  directorUserId: string | null;
}
export interface HierarchyTeam {
  id: string;
  name: string;
  leadUserId: string | null;
  managerUserId: string | null;
  version: number;
}
export interface Hierarchy {
  people: HierarchyPerson[];
  teams: HierarchyTeam[];
}
export interface Placement {
  teamId?: string | null;
  leadsTeamId?: string;
  newTeamName?: string;
  managedTeamIds?: string[];
  directorUserId?: string | null;
  managerUserIds?: string[];
}
export type Rank = 'head' | 'director' | 'manager' | 'leader' | 'sales';

export function rankOf(roles: readonly string[]): Rank {
  if (roles.includes('head_of_sales')) return 'head';
  if (roles.includes('sales_director')) return 'director';
  if (roles.includes('sales_manager')) return 'manager';
  if (roles.includes('team_leader')) return 'leader';
  return 'sales';
}
const MEMBER_ROLES = ['property_advisor', 'property_consultant', 'senior', 'expert', 'team_leader'];
export const isMemberRank = (roles: readonly string[]) =>
  roles.some((r) => MEMBER_ROLES.includes(r));

/** What a placement form holds; empty strings mean "none". */
export interface PlacementDraft {
  teamId: string;
  leadMode: 'existing' | 'new';
  leadsTeamId: string;
  newTeamName: string;
  managedTeamIds: string[];
  directorUserId: string;
  managerUserIds: string[];
}
export function draftFor(data: Hierarchy, userId: string | null): PlacementDraft {
  const person = data.people.find((p) => p.userId === userId);
  const led = data.teams.find((t) => !!userId && t.leadUserId === userId);
  return {
    teamId: person?.teamId ?? '',
    leadMode: data.teams.length ? 'existing' : 'new',
    leadsTeamId: led?.id ?? '',
    newTeamName: '',
    managedTeamIds: data.teams
      .filter((t) => !!userId && t.managerUserId === userId)
      .map((t) => t.id),
    directorUserId: person?.directorUserId ?? '',
    managerUserIds: data.people
      .filter((p) => !!userId && p.directorUserId === userId)
      .map((p) => p.userId),
  };
}
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
/** Only what the form changed, limited to what the chosen roles allow. */
export function placementFrom(
  roles: readonly string[],
  draft: PlacementDraft,
  initial: PlacementDraft,
): Placement | undefined {
  const out: Placement = {};
  const leads = !!initial.leadsTeamId;
  if (roles.includes('team_leader') && !leads) {
    if (draft.leadMode === 'new' && draft.newTeamName.trim())
      out.newTeamName = draft.newTeamName.trim();
    else if (draft.leadMode === 'existing' && draft.leadsTeamId)
      out.leadsTeamId = draft.leadsTeamId;
  } else if (!leads && isMemberRank(roles) && draft.teamId !== initial.teamId) {
    out.teamId = draft.teamId || null;
  }
  if (roles.includes('sales_manager')) {
    if (!same(draft.managedTeamIds, initial.managedTeamIds))
      out.managedTeamIds = draft.managedTeamIds;
    if (draft.directorUserId !== initial.directorUserId)
      out.directorUserId = draft.directorUserId || null;
  }
  if (roles.includes('sales_director') && !same(draft.managerUserIds, initial.managerUserIds))
    out.managerUserIds = draft.managerUserIds;
  return Object.keys(out).length ? out : undefined;
}
/** A new Team Leader has to be given a team. */
export function leaderNeedsTeam(
  roles: readonly string[],
  draft: PlacementDraft,
  initial: PlacementDraft,
) {
  if (!roles.includes('team_leader') || initial.leadsTeamId) return false;
  return draft.leadMode === 'new' ? draft.newTeamName.trim().length < 2 : !draft.leadsTeamId;
}
