import { Component, computed, inject, input, output, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import {
  draftFor,
  isMemberRank,
  leaderNeedsTeam,
  placementFrom,
  rankOf,
  type Hierarchy,
  type HierarchyPerson,
  type HierarchyTeam,
  type Placement,
  type PlacementDraft,
} from '../../../sales-hierarchy';
import { TeamApi } from '../../../team-api.service';
import { PlacementFields } from './placement-fields';

export interface TeamNode {
  team: HierarchyTeam;
  leader: HierarchyPerson | null;
  members: HierarchyPerson[];
}
export interface ManagerNode {
  person: HierarchyPerson;
  teams: TeamNode[];
}
export interface DirectorNode {
  person: HierarchyPerson;
  managers: ManagerNode[];
  /** Teams a director manages in person. */
  teams: TeamNode[];
}
type Dragged = { kind: 'team' | 'manager' | 'person'; id: string };

/** The sales chain as a map: Head of Sales on top, then directors, managers,
 * teams and people. Cards can be dragged to a new place, or opened to edit. */
@Component({
  selector: 'app-sales-structure',
  imports: [NgTemplateOutlet, PlacementFields],
  templateUrl: './sales-structure.html',
  styleUrls: ['../../admin-shell/admin-ui.scss', '../company-ui.scss', './sales-structure.scss'],
})
export class SalesStructure {
  private readonly api = inject(TeamApi);
  readonly data = input.required<Hierarchy>();
  readonly lang = input<'en' | 'ar'>('en');
  readonly canManage = input(false);
  /** Emitted after a change was saved, so the page reloads. */
  readonly changed = output<void>();

  readonly saving = signal(false);
  readonly error = signal('');
  /** The person whose reporting line is lit up. */
  readonly focus = signal<string | null>(null);
  readonly dragged = signal<Dragged | null>(null);
  readonly over = signal<string | null>(null);
  readonly editing = signal<HierarchyPerson | null>(null);
  readonly draft = signal<PlacementDraft>(draftFor({ people: [], teams: [] }, null));
  private initial = this.draft();

  t(en: string, ar: string) {
    return this.lang() === 'ar' ? ar : en;
  }
  private readonly byRank = computed(() => {
    const out: Record<string, HierarchyPerson[]> = {};
    for (const p of this.data().people) (out[rankOf(p.roles)] ??= []).push(p);
    return out;
  });
  readonly heads = computed(() => this.byRank()['head'] ?? []);
  private teamNode(team: HierarchyTeam): TeamNode {
    const leader = this.data().people.find((p) => p.userId === team.leadUserId) ?? null;
    return {
      team,
      leader,
      members: this.data().people.filter(
        (p) => p.teamId === team.id && p.userId !== team.leadUserId && isMemberRank(p.roles),
      ),
    };
  }
  private managerNode(person: HierarchyPerson): ManagerNode {
    return {
      person,
      teams: this.data()
        .teams.filter((t) => t.managerUserId === person.userId)
        .map((t) => this.teamNode(t)),
    };
  }
  readonly directors = computed<DirectorNode[]>(() =>
    (this.byRank()['director'] ?? []).map((person) => ({
      person,
      managers: (this.byRank()['manager'] ?? [])
        .filter((m) => m.directorUserId === person.userId)
        .map((m) => this.managerNode(m)),
      teams: this.managerNode(person).teams,
    })),
  );
  /** Managers who do not report to a listed director. */
  readonly freeManagers = computed(() => {
    const directors = new Set((this.byRank()['director'] ?? []).map((d) => d.userId));
    return (this.byRank()['manager'] ?? [])
      .filter((m) => !m.directorUserId || !directors.has(m.directorUserId))
      .map((m) => this.managerNode(m));
  });
  readonly freeTeams = computed(() => {
    const above = new Set(
      [...(this.byRank()['manager'] ?? []), ...(this.byRank()['director'] ?? [])].map(
        (p) => p.userId,
      ),
    );
    return this.data()
      .teams.filter((t) => !t.managerUserId || !above.has(t.managerUserId))
      .map((t) => this.teamNode(t));
  });
  readonly freePeople = computed(() => {
    const teams = new Set(this.data().teams.map((t) => t.id));
    return this.data().people.filter(
      (p) => ['sales', 'leader'].includes(rankOf(p.roles)) && !(p.teamId && teams.has(p.teamId)),
    );
  });
  /** How much of the chain is connected: every link that should exist. */
  readonly coverage = computed(() => {
    const ranks = this.byRank();
    const managers = ranks['manager']?.length ?? 0;
    const teams = this.data().teams.length;
    const people = (ranks['sales']?.length ?? 0) + (ranks['leader']?.length ?? 0);
    const total = managers + teams + people;
    const loose = this.freeManagers().length + this.freeTeams().length + this.freePeople().length;
    return {
      total,
      loose,
      percent: total ? Math.round(((total - loose) / total) * 100) : 0,
    };
  });
  readonly counts = computed(() => [
    { n: this.byRank()['director']?.length ?? 0, label: this.t('Directors', 'مدير إدارة') },
    { n: this.byRank()['manager']?.length ?? 0, label: this.t('Managers', 'مدير مبيعات') },
    { n: this.data().teams.length, label: this.t('Teams', 'فريق') },
    {
      n: (this.byRank()['sales']?.length ?? 0) + (this.byRank()['leader']?.length ?? 0),
      label: this.t('Salespeople', 'سيلز'),
    },
  ]);
  /** The focused person with everyone above and below them. */
  readonly line = computed(() => {
    const id = this.focus();
    if (!id) return null;
    const { people, teams } = this.data();
    const ids = new Set<string>([id, ...this.heads().map((h) => h.userId)]);
    const person = (x: string | null) => people.find((p) => p.userId === x);
    const climb = (userId: string | null) => {
      const p = person(userId);
      if (!p) return;
      ids.add(p.userId);
      if (p.directorUserId) ids.add(p.directorUserId);
    };
    const downTeam = (t: HierarchyTeam) => {
      ids.add(t.id);
      for (const p of people) if (p.teamId === t.id) ids.add(p.userId);
    };
    const me = person(id);
    if (!me) return null;
    const rank = rankOf(me.roles);
    if (rank === 'head') return null;
    climb(id);
    const own = teams.find((t) => t.id === me.teamId);
    if (own && (rank === 'sales' || rank === 'leader')) {
      ids.add(own.id);
      if (own.leadUserId) ids.add(own.leadUserId);
      climb(own.managerUserId);
      if (rank === 'leader') downTeam(own);
    }
    const managers = rank === 'director' ? people.filter((p) => p.directorUserId === id) : [];
    for (const m of [me, ...managers]) {
      ids.add(m.userId);
      for (const t of teams) if (t.managerUserId === m.userId) downTeam(t);
    }
    return ids;
  });
  dim(id: string) {
    const line = this.line();
    return !!line && !line.has(id);
  }
  initials(name: string) {
    return name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase();
  }
  rankName(p: HierarchyPerson) {
    return {
      head: this.t('Head of Sales', 'رئيس قطاع المبيعات'),
      director: this.t('Sales Director', 'مدير إدارة المبيعات'),
      manager: this.t('Sales Manager', 'مدير مبيعات'),
      leader: this.t('Team Leader', 'قائد الفريق'),
      sales: this.t('Sales', 'سيلز'),
    }[rankOf(p.roles)];
  }

  open(p: HierarchyPerson) {
    if (!this.canManage()) return;
    this.error.set('');
    this.initial = draftFor(this.data(), p.userId);
    this.draft.set(this.initial);
    this.editing.set(p);
  }
  close() {
    if (!this.saving()) this.editing.set(null);
  }
  async save() {
    const p = this.editing();
    if (!p) return;
    if (leaderNeedsTeam(p.roles, this.draft(), this.initial)) {
      this.error.set(this.t('Choose a team for the Team Leader.', 'اختر فريق لقائد الفريق.'));
      return;
    }
    const placement = placementFrom(p.roles, this.draft(), this.initial);
    if (!placement || (await this.apply(p.userId, placement))) this.editing.set(null);
  }
  private async apply(userId: string, placement: Placement) {
    if (this.saving()) return false;
    this.saving.set(true);
    this.error.set('');
    try {
      await this.api.place(userId, placement);
      this.changed.emit();
      return true;
    } catch (e) {
      this.error.set((e as Error).message);
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  drag(event: DragEvent, kind: Dragged['kind'], id: string) {
    if (!this.canManage()) return;
    event.stopPropagation();
    event.dataTransfer?.setData('text/plain', id);
    this.dragged.set({ kind, id });
  }
  endDrag() {
    this.dragged.set(null);
    this.over.set(null);
  }
  /** A slot accepts one kind of card. */
  allow(event: DragEvent, kind: Dragged['kind'], slot: string) {
    if (this.dragged()?.kind !== kind) return;
    event.preventDefault();
    event.stopPropagation();
    this.over.set(slot);
  }
  /** Drop a card on a new parent; null takes it out of the chain. */
  async drop(event: DragEvent, kind: Dragged['kind'], parent: string | null) {
    const item = this.dragged();
    if (item?.kind !== kind) return;
    event.preventDefault();
    event.stopPropagation();
    this.endDrag();
    await this.move(item, parent);
  }
  async move(item: Dragged, parent: string | null) {
    const { people, teams } = this.data();
    if (item.kind === 'manager') {
      const m = people.find((p) => p.userId === item.id);
      if (m && (m.directorUserId ?? null) !== parent)
        await this.apply(item.id, { directorUserId: parent });
      return;
    }
    if (item.kind === 'person') {
      const p = people.find((x) => x.userId === item.id);
      if (p && (p.teamId ?? null) !== parent) await this.apply(item.id, { teamId: parent });
      return;
    }
    const team = teams.find((t) => t.id === item.id);
    if (!team || (team.managerUserId ?? null) === parent) return;
    const owner = parent ?? team.managerUserId;
    if (!owner) return;
    const current = teams.filter((t) => t.managerUserId === owner).map((t) => t.id);
    await this.apply(owner, {
      managedTeamIds: parent ? [...current, team.id] : current.filter((id) => id !== team.id),
    });
  }
}
