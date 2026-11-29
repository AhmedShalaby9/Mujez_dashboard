import { Component, computed, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PersonPicker } from '../../../shared/person-picker';
import { isMemberRank, type Hierarchy, type PlacementDraft } from '../../../sales-hierarchy';

/** The hierarchy questions that match someone's roles. */
@Component({
  selector: 'app-placement-fields',
  imports: [FormsModule, PersonPicker],
  templateUrl: './placement-fields.html',
  styleUrls: ['../../admin-shell/admin-ui.scss', './placement-fields.scss'],
})
export class PlacementFields {
  readonly data = input.required<Hierarchy>();
  readonly roles = input.required<readonly string[]>();
  /** The person being edited; null while inviting. */
  readonly userId = input<string | null>(null);
  readonly lang = input<'en' | 'ar'>('en');
  readonly draft = model.required<PlacementDraft>();

  readonly ledTeam = computed(() =>
    this.data().teams.find((t) => !!this.userId() && t.leadUserId === this.userId()),
  );
  readonly isLeader = computed(() => this.roles().includes('team_leader'));
  readonly isMember = computed(() => !this.isLeader() && isMemberRank(this.roles()));
  readonly isManager = computed(() => this.roles().includes('sales_manager'));
  readonly isDirector = computed(() => this.roles().includes('sales_director'));
  readonly directors = computed(() => this.withRole('sales_director'));
  readonly managers = computed(() => this.withRole('sales_manager'));
  readonly directorPeople = computed(() =>
    this.directors().map((d) => ({ id: d.userId, name: d.name })),
  );

  t(en: string, ar: string) {
    return this.lang() === 'ar' ? ar : en;
  }
  private withRole(role: string) {
    return this.data().people.filter((p) => p.roles.includes(role) && p.userId !== this.userId());
  }
  name(userId: string | null) {
    return this.data().people.find((p) => p.userId === userId)?.name ?? '';
  }
  /** Someone else currently holding the slot, who would be replaced. */
  other(userId: string | null) {
    return userId && userId !== this.userId() ? this.name(userId) : '';
  }
  set(patch: Partial<PlacementDraft>) {
    this.draft.set({ ...this.draft(), ...patch });
  }
  toggle(key: 'managedTeamIds' | 'managerUserIds', id: string, on: boolean) {
    const rest = this.draft()[key].filter((x) => x !== id);
    this.set({ [key]: on ? [...rest, id] : rest });
  }
}
