import { DateTimePicker } from '../../../shared/date-time-picker';
import { Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiError, AuthService } from '../../../auth.service';
import { PhoneInput } from '../../../phone-input';
import { CompanyUiState } from '../company-ui-state';

export interface AiLeadMatch {
  id: string;
  version: number;
  name: string;
  phone: string;
  ownerName: string | null;
}
/** A CRM action the AI prepared. Nothing is saved until the person confirms;
 * the save goes through the normal CRM endpoints with their own permissions. */
export interface AiChatAction {
  kind: 'create_lead' | 'assign_lead' | 'create_task';
  values: Record<string, any>;
  agentName: string | null;
  agentMatched: string | null;
  leadQuery: string | null;
  leadMatches: AiLeadMatch[];
  status: 'pending' | 'done' | 'dismissed';
  resultId?: string;
  resultLabel?: string;
}
type Person = { id: string; name: string };

const SOURCES: [string, string, string][] = [
  ['manual', 'Manual', 'يدوي'],
  ['referral', 'Referral', 'ترشيح'],
  ['website', 'Website', 'الموقع'],
  ['phone', 'Phone', 'هاتف'],
  ['walk_in', 'Walk-in', 'زيارة'],
  ['social', 'Social media', 'سوشيال ميديا'],
  ['other', 'Other', 'أخرى'],
];

@Component({
  selector: 'app-ai-action',
  imports: [DateTimePicker, FormsModule, RouterLink, PhoneInput],
  templateUrl: './ai-action.html',
  styleUrl: './ai-action.scss',
})
export class AiAction implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly ui = inject(CompanyUiState);
  readonly action = input.required<AiChatAction>();
  readonly messageId = input.required<string>();
  /** The updated action after it was saved or dismissed. */
  readonly changed = output<AiChatAction>();
  readonly sources = SOURCES;
  t(en: string, ar: string) {
    return this.ui.lang() === 'ar' ? ar : en;
  }

  readonly people = signal<Person[]>([]);
  /** Unit types for "What they want", the same list the lead form uses. */
  readonly wantTypes = signal<string[]>([]);
  readonly loadingPeople = signal(true);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly showOptional = signal(false);
  /** Duplicate leads the CRM found for this phone. */
  readonly duplicates = signal<{ id: string; name: string }[]>([]);
  private requestId = crypto.randomUUID();

  // form values
  name = '';
  phone = '';
  want = '';
  source = '';
  email = '';
  budgetEgp: number | null = null;
  segment = '';
  comment = '';
  ownerId = '';
  leadId = '';
  title = '';
  description = '';
  dueDate = '';
  priority = 'med';

  readonly heading = computed(() => {
    const k = this.action().kind;
    return k === 'create_lead'
      ? this.t('New lead', 'عميل جديد')
      : k === 'assign_lead'
        ? this.t('Assign lead', 'تعيين عميل')
        : this.t('New task', 'مهمة جديدة');
  });

  ngOnInit() {
    const v = this.action().values ?? {};
    this.name = v['name'] ?? '';
    this.phone = egyptPhone(v['phone'] ?? '');
    this.want = v['want'] ?? '';
    this.source = v['source'] ?? '';
    this.email = v['email'] ?? '';
    this.budgetEgp = v['budgetEgp'] ?? null;
    this.segment = v['segment'] ?? '';
    this.comment = v['comment'] ?? '';
    this.ownerId = v['ownerId'] ?? v['assigneeId'] ?? '';
    this.leadId = v['leadId'] ?? '';
    this.title = v['title'] ?? '';
    this.description = v['description'] ?? '';
    this.dueDate = v['dueDate'] ?? '';
    this.priority = v['priority'] ?? 'med';
    // Optional details start open when the AI already filled some of them.
    this.showOptional.set(!!(this.email || this.budgetEgp || this.segment || this.comment));
    if (this.action().status === 'pending') void this.loadPeople();
  }
  private async loadPeople() {
    try {
      if (this.action().kind === 'create_task') {
        const r = await this.auth.request('/api/v1/tasks/options');
        this.people.set(r.assignees ?? []);
      } else {
        const r = await this.auth.request('/api/v1/leads/options');
        this.people.set(r.owners ?? []);
        this.wantTypes.set(r.wantTypes ?? []);
        this.matchWant();
      }
    } catch {
      this.people.set([]);
    } finally {
      this.loadingPeople.set(false);
    }
  }

  /** The AI may describe the request in words ("3BR in New Cairo"): use the
   * matching unit type when there is one, and keep the rest as the comment. */
  private matchWant() {
    const said = this.want.trim();
    if (!said) return;
    const types = this.wantTypes();
    const exact = types.find((w) => w.toLowerCase() === said.toLowerCase());
    const inside = types
      .filter((w) =>
        new RegExp('\\b' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(said),
      )
      .sort((a, b) => b.length - a.length)[0];
    const pick = exact ?? inside ?? '';
    if (!exact) {
      const note = this.t('Looking for: ', 'يبحث عن: ') + said;
      this.comment = this.comment ? note + '\n' + this.comment : note;
      this.showOptional.set(true);
    }
    this.want = pick;
  }
  /** Required fields still empty, in the order the form shows them. */
  missing() {
    const k = this.action().kind;
    const m: string[] = [];
    if (k === 'create_lead') {
      if (this.name.trim().length < 2) m.push(this.t('Name', 'الاسم'));
      if (!/^\+20\d{9,10}$/.test(this.phone)) m.push(this.t('Phone', 'الموبايل'));
      if (!this.source) m.push(this.t('Source', 'المصدر'));
    } else if (k === 'assign_lead') {
      if (!this.leadId) m.push(this.t('Lead', 'العميل'));
      if (!this.ownerId) m.push(this.t('Agent', 'الموظف'));
    } else {
      if (this.title.trim().length < 2) m.push(this.t('Title', 'العنوان'));
      if (!this.priority) m.push(this.t('Priority', 'الأولوية'));
    }
    return m;
  }
  personName(id: string) {
    return this.people().find((p) => p.id === id)?.name ?? '';
  }

  private message(e: unknown) {
    if (e instanceof ApiError) {
      if (e.status === 403)
        return this.t(
          'You don’t have permission to do this in the CRM.',
          'ليس لديك صلاحية لتنفيذ هذا في النظام.',
        );
      if (e.details['code'] === 'duplicate_lead') {
        this.duplicates.set(
          (e.details['duplicates'] ?? []).map((d: any) => ({
            id: d.id,
            name: typeof d.name === 'string' ? d.name : (d.name?.en ?? d.name?.ar ?? ''),
          })),
        );
        return this.t(
          'A lead with this phone number already exists.',
          'يوجد عميل بنفس رقم الموبايل بالفعل.',
        );
      }
      if (e.status === 409)
        return this.t(
          'This record changed meanwhile. Try again.',
          'تم تعديل هذا السجل في نفس الوقت. حاول مرة أخرى.',
        );
    }
    return (e as Error)?.message || this.t('Something went wrong.', 'حدث خطأ.');
  }

  async confirm() {
    if (this.saving() || this.missing().length) return;
    this.saving.set(true);
    this.error.set('');
    this.duplicates.set([]);
    const kind = this.action().kind;
    try {
      let resultId = '';
      let resultLabel = '';
      if (kind === 'create_lead') {
        const lead = await this.auth.request('/api/v1/leads', {
          requestId: this.requestId,
          name: this.name.trim(),
          phone: this.phone.trim(),
          want: this.want,
          source: this.source,
          ...(this.email.trim() ? { email: this.email.trim() } : {}),
          ...(this.budgetEgp && this.budgetEgp > 0
            ? { budgetMinor: String(Math.round(this.budgetEgp * 100)) }
            : {}),
          ...(this.segment ? { segment: this.segment } : {}),
          ...(this.comment.trim() ? { firstComment: this.comment.trim() } : {}),
          ...(this.ownerId ? { ownerId: this.ownerId } : {}),
        });
        resultId = lead.id;
        resultLabel = this.name.trim();
      } else if (kind === 'assign_lead') {
        // Fresh version: the match may be minutes old.
        const lead = await this.auth.request('/api/v1/leads/' + this.leadId);
        await this.auth.request('/api/v1/leads/bulk/assign', {
          requestId: this.requestId,
          items: [{ id: lead.id, version: lead.version }],
          ownerId: this.ownerId,
        });
        resultId = lead.id;
        const n = lead.name;
        resultLabel =
          (typeof n === 'string' ? n : (n?.en ?? n?.ar ?? '')) +
          ' → ' +
          this.personName(this.ownerId);
      } else {
        const task = await this.auth.request('/api/v1/tasks', {
          requestId: this.requestId,
          title: this.title.trim(),
          priority: this.priority,
          ...(this.description.trim() ? { description: this.description.trim() } : {}),
          ...(this.dueDate ? { dueDate: this.dueDate } : {}),
          ...(this.ownerId ? { assigneeId: this.ownerId } : {}),
          ...(this.leadId ? { leadId: this.leadId } : {}),
        });
        resultId = task.id;
        resultLabel = this.title.trim();
      }
      await this.mark('done', resultId, resultLabel);
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.saving.set(false);
    }
  }
  async dismiss() {
    if (this.saving()) return;
    try {
      await this.mark('dismissed');
    } catch (e) {
      this.error.set(this.message(e));
    }
  }
  private async mark(status: 'done' | 'dismissed', resultId?: string, resultLabel?: string) {
    const body: Record<string, string> = { status };
    if (resultId) body['resultId'] = resultId;
    if (resultLabel) body['resultLabel'] = resultLabel.slice(0, 200);
    let action: AiChatAction = { ...this.action(), status, resultId, resultLabel };
    try {
      const r = await this.auth.request(
        `/api/v1/ai-chat/messages/${this.messageId()}/action`,
        body,
      );
      action = r.action;
    } catch (e) {
      // The CRM change itself succeeded; only the chat's record of it failed.
      if (status !== 'done') throw e;
    }
    this.changed.emit(action);
  }
  resultLink() {
    const a = this.action();
    if (a.kind === 'create_task') return { path: '/company/tasks', query: {} };
    return { path: '/company/leads', query: { leadId: a.resultId } };
  }
}
/** Normalizes an Egyptian number the AI passed ("01011223344",
 * "+20 101 122 3344", "201011223344") to the phone field's "+20…" value. */
export function egyptPhone(raw: string) {
  const d = String(raw).replace(/\D/g, '');
  if (!d) return '';
  // Already international ("+44…" / "0044…"): keep its own country.
  if (/^\s*(\+|00)/.test(String(raw)) && !d.replace(/^00/, '').startsWith('20'))
    return '+' + d.replace(/^00/, '');
  if (d.startsWith('20') && d.length >= 11) return '+' + d;
  if (d.startsWith('0') && d.length >= 10) return '+20' + d.slice(1);
  return '+20' + d;
}
