import { CompactAmountDirective } from '../../../compact-amount.directive';
import { Router } from '@angular/router';
import { VoiceNote } from '../../../shared/voice-note';
import { Component, computed, inject, signal, DestroyRef, HostListener } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CompanyUiState } from '../company-ui-state';
import { AuthService } from '../../../auth.service';
import {
  SalesApi,
  SALES_STAGES,
  BROKERAGE_LEAD_STATUSES,
  STAGE_COLORS,
  CLOSED_BROKERAGE_STATUSES,
  isClosedStage,
  STAGE_NAMES,
  salesMoney,
  minorAmount,
  majorAmount,
  type SalesDeal,
  type SalesLead,
  type SalesActivity,
  type SalesStage,
} from '../../../sales-api.service';
@Component({
  selector: 'app-pipeline',
  imports: [CompactAmountDirective, FormsModule, VoiceNote],
  templateUrl: './pipeline.html',
  styleUrls: [
    '../../admin-shell/admin-ui.scss',
    '../../admin-shell/admin-table.scss',
    '../company-ui.scss',
    '../activity-feed.scss',
    './pipeline.scss',
  ],
})
export class Pipeline {
  private readonly ui = inject(CompanyUiState);
  readonly api = inject(SalesApi);
  readonly auth = inject(AuthService);
  private readonly destroy = inject(DestroyRef);
  readonly lang = this.ui.lang;
  readonly ar = computed(() => this.lang() === 'ar');
  t(en: string, ar: string) {
    return this.ar() ? ar : en;
  }
  readonly isBrokerage = computed(() => {
    const user = this.auth.user();
    return (user?.company?.type ?? user?.workspace?.company?.type) === 'brokerage';
  });
  readonly stages = computed(() => (this.isBrokerage() ? BROKERAGE_LEAD_STATUSES : SALES_STAGES));
  readonly stageNames = computed(() => STAGE_NAMES[this.lang()]);
  readonly money = salesMoney;
  readonly deals = signal<SalesDeal[]>([]);
  readonly stats = signal<
    Array<{ stage: SalesStage; count: number; saleMinor: string; unsetCount?: number }>
  >([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly q = signal('');
  readonly loading = signal(false);
  readonly error = signal('');
  readonly saving = signal(false);
  readonly formError = signal('');
  readonly canManage = computed(
    () => this.auth.user()?.permissions.includes('pipeline.manage') ?? false,
  );
  readonly canMove = computed(
    () =>
      this.auth
        .user()
        ?.permissions.includes(this.isBrokerage() ? 'leads.manage' : 'pipeline.manage') ?? false,
  );
  boardStatus(d: SalesDeal) {
    return this.isBrokerage() ? (d.brokerageStatus ?? 'new_lead') : d.stage;
  }
  isClosed(status: string) {
    return this.isBrokerage() ? CLOSED_BROKERAGE_STATUSES.includes(status) : isClosedStage(status);
  }
  readonly columns = computed(() =>
    this.stages().map((stage) => ({
      stage,
      items: this.deals().filter((d) => this.boardStatus(d) === stage),
      count: this.stats().find((s) => s.stage === stage)?.count ?? 0,
      total: this.stats().find((s) => s.stage === stage)?.saleMinor ?? '0',
      unsetCount: this.stats().find((s) => s.stage === stage)?.unsetCount ?? 0,
    })),
  );
  readonly dialog = signal(false);
  readonly editing = signal<SalesDeal | null>(null);
  readonly leadOptions = signal<
    Array<{ id: string; reference: string; name: { en: string; ar: string }; version: number }>
  >([]);
  readonly optionTotal = signal(0);
  readonly optionPage = signal(1);
  readonly optionSearch = signal('');
  readonly optionsLoading = signal(false);
  readonly reason = signal('');
  draft = { leadId: '', title: '', titleAr: '', type: 'sale', value: '' };
  private serial = 0;
  private optionsSerial = 0;
  private formRequest = crypto.randomUUID();
  private readonly router = inject(Router, { optional: true });
  // ---- board / list ----
  /** Board (columns by status) or a list; remembered in this browser. */
  readonly view = signal<'board' | 'list'>(readView());
  setView(v: 'board' | 'list') {
    this.view.set(v);
    try {
      localStorage.setItem('mujez.pipeline.view', v);
    } catch {
      /* private mode */
    }
  }
  /** Every loaded card, in board order (by status, then as loaded). */
  readonly rows = computed(() => this.columns().flatMap((c) => c.items));

  // ---- details sidebar ----
  readonly side = signal<SideDetail | null>(null);
  readonly sideLoading = signal(false);
  readonly sideError = signal('');
  private sideSerial = 0;
  /** Opens the lead or cold call behind a pipeline card in the sidebar. */
  async openItem(d: SalesDeal) {
    if (this.dragging()) return;
    const serial = ++this.sideSerial;
    this.side.set({ deal: d, lead: null, cold: null, activity: [] });
    this.sideLoading.set(true);
    this.sideError.set('');
    try {
      if (d.kind === 'cold_call' && d.coldCallId) {
        const r = await this.api.get('cold-calls/' + d.coldCallId + '/history', { page: '1' });
        if (serial === this.sideSerial)
          this.side.set({ deal: d, lead: null, cold: r.item, activity: r.history ?? [] });
      } else if (d.leadId) {
        const [lead, acts] = await Promise.all([
          this.api.get('leads/' + d.leadId),
          this.api.get('leads/' + d.leadId + '/activities'),
        ]);
        if (serial === this.sideSerial)
          this.side.set({ deal: d, lead, cold: null, activity: acts.items ?? [] });
      }
    } catch (e) {
      if (serial === this.sideSerial) this.sideError.set((e as Error).message);
    } finally {
      if (serial === this.sideSerial) this.sideLoading.set(false);
    }
  }
  closeSide() {
    this.sideSerial++;
    this.side.set(null);
    this.sideLoading.set(false);
  }
  @HostListener('document:keydown.escape')
  escape() {
    if (this.side() && !this.dialog()) this.closeSide();
  }
  /** The full lead page (opens the lead) or the cold calls page (searches it). */
  openFull(s: SideDetail) {
    const d = s.deal;
    this.closeSide();
    if (d.kind === 'cold_call')
      void this.router?.navigate(['/company/cold-calls'], {
        queryParams: { q: s.cold?.phone || d.contact.en },
      });
    else if (d.leadId)
      void this.router?.navigate(['/company/leads'], { queryParams: { leadId: d.leadId } });
  }
  sideName(s: SideDetail) {
    const n = s.lead?.name ?? s.deal.contact;
    return (this.ar() ? n.ar || n.en : n.en || n.ar) || '—';
  }
  sidePhone(s: SideDetail): string {
    return s.lead?.phone ?? s.cold?.phone ?? '';
  }
  telLink(phone: string) {
    return 'tel:' + phone.replace(/[^\d+]/g, '');
  }
  waLink(phone: string) {
    return 'https://wa.me/' + phone.replace(/\D/g, '');
  }
  /** One line per activity: a title, an optional note and details. */
  leadActivity(a: SalesActivity) {
    const labels: Record<string, [string, string]> = {
      'lead.created': ['Lead created', 'تم إنشاء العميل'],
      'lead.updated': ['Lead details updated', 'تم تعديل البيانات'],
      'lead.stage_changed': ['Stage changed', 'تم تغيير المرحلة'],
      'lead.status_changed': ['Lead status changed', 'تم تغيير حالة العميل'],
      'lead.note_added': ['Comment', 'تعليق'],
      'lead.call_logged': ['Call', 'مكالمة'],
      'lead.whatsapp_logged': ['WhatsApp', 'واتساب'],
      'lead.archived': ['Lead archived', 'تمت الأرشفة'],
      'lead.restored': ['Lead restored', 'تمت الاستعادة'],
      'lead.routed': ['Lead automatically assigned', 'تم توزيع العميل آلياً'],
      'lead.assigned': ['Lead assigned', 'تم إسناد العميل'],
      'lead.reassigned': ['Lead reassigned', 'تمت إعادة الإسناد'],
      'lead.sla_reassigned': ['SLA reassignment', 'إعادة إسناد بسبب المهلة'],
      'deal.created': ['Pipeline opportunity created', 'تم إنشاء فرصة'],
      'deal.updated': ['Pipeline opportunity updated', 'تم تعديل الفرصة'],
    };
    const d = a.details ?? {};
    const details: string[] = [];
    if (d['from'] && d['to'])
      details.push(
        (this.stageNames()[d['from'] as SalesStage] ?? d['from']) +
          ' → ' +
          (this.stageNames()[d['to'] as SalesStage] ?? d['to']),
      );
    if (d['outcome']) details.push(this.outcomeLabel(String(d['outcome'])));
    if (d['toUserName'])
      details.push(
        (d['fromUserName'] ?? this.t('Unassigned', 'دون مسؤول')) + ' → ' + d['toUserName'],
      );
    else if (d['ownerName']) details.push(String(d['ownerName']));
    if (d['reason']) details.push(String(d['reason']));
    return {
      title: labels[a.kind]?.[this.ar() ? 1 : 0] ?? humanize(a.kind),
      note: d['note'] ? String(d['note']) : '',
      details,
    };
  }
  coldActivityTitle(kind: string) {
    const labels: Record<string, [string, string]> = {
      call: ['Call', 'مكالمة'],
      note: ['Comment', 'تعليق'],
      follow_up: ['Callback scheduled', 'موعد معاودة'],
      assigned: ['Assigned', 'إسناد'],
      unassigned: ['Unassigned', 'إلغاء الإسناد'],
      imported: ['Imported', 'تم الاستيراد'],
      converted: ['Converted to lead', 'تحويل لعميل'],
      pipeline_status: ['Pipeline status', 'حالة الصفقات'],
    };
    return labels[kind]?.[this.ar() ? 1 : 0] ?? humanize(kind);
  }
  outcomeLabel(k: string) {
    const m: Record<string, [string, string]> = {
      answered: ['Answered', 'تم الرد'],
      no_answer: ['No answer', 'لا يرد'],
      whatsapp: ['WhatsApp', 'واتساب'],
      busy: ['Busy', 'مشغول'],
      switched_off: ['Switched off', 'مغلق'],
      wrong_number: ['Wrong number', 'رقم خاطئ'],
      callback: ['Call back requested', 'طلب معاودة'],
      call_back: ['Call back requested', 'طلب معاودة'],
      interested: ['Interested', 'مهتم'],
      not_interested: ['Not interested', 'غير مهتم'],
    };
    return m[k]?.[this.ar() ? 1 : 0] ?? humanize(k);
  }
  voiceId(a: { details?: Record<string, any> | null }): string | null {
    return (a.details?.['voiceNoteId'] as string) ?? null;
  }
  leadVoicePath(s: SideDetail, a: SalesActivity) {
    return '/api/v1/leads/' + s.lead?.id + '/voice-notes/' + this.voiceId(a) + '/audio';
  }
  coldVoicePath(s: SideDetail, a: ColdActivity) {
    return '/api/v1/cold-calls/' + s.cold?.id + '/voice-notes/' + this.voiceId(a) + '/audio';
  }
  when(v: string | null | undefined) {
    if (!v) return '—';
    return new Date(v).toLocaleString(this.ar() ? 'ar-EG' : 'en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  constructor() {
    void this.reload();
    this.destroy.onDestroy(() => {
      this.serial++;
      this.optionsSerial++;
    });
  }
  readonly segmentFilter = signal<'all' | 'res' | 'com'>('all');
  setSegment(s: 'all' | 'res' | 'com') {
    this.segmentFilter.set(s);
    void this.reload();
  }
  daysInStage(d: SalesDeal) {
    return d.stageChangedAt
      ? Math.max(0, Math.floor((Date.now() - new Date(d.stageChangedAt).getTime()) / 86400000))
      : null;
  }
  async reload(page = 1) {
    const serial = ++this.serial;
    this.loading.set(true);
    this.error.set('');
    try {
      const r = await this.api.get('pipeline', {
        page: String(page),
        limit: '100',
        ...(this.segmentFilter() !== 'all' ? { segment: this.segmentFilter() } : {}),
        ...(this.q().trim() ? { q: this.q().trim() } : {}),
      });
      if (serial === this.serial) {
        this.deals.set(page === 1 ? r.items : [...this.deals(), ...r.items]);
        this.total.set(r.total);
        this.stats.set(r.stats);
        this.page.set(page);
      }
    } catch (e) {
      if (serial === this.serial) this.error.set((e as Error).message);
    } finally {
      if (serial === this.serial) this.loading.set(false);
    }
  }
  readonly stageColor = STAGE_COLORS;
  readonly toast = signal('');
  private say(msg: string) {
    this.toast.set(msg);
    setTimeout(() => this.toast.set(''), 3500);
  }
  readonly openValue = computed(() =>
    this.stats()
      .filter((x) => !this.isClosed(x.stage))
      .reduce((n, x) => n + BigInt(x.saleMinor), 0n)
      .toString(),
  );
  readonly openUnsetCount = computed(() =>
    this.stats()
      .filter((x) => !this.isClosed(x.stage))
      .reduce((n, x) => n + (x.unsetCount ?? 0), 0),
  );
  notSet() {
    return this.t('Not set', 'غير محدد');
  }
  pending(d: SalesDeal) {
    return d.opportunityId === null;
  }
  displayMoney(value: string | null) {
    return value === null ? this.notSet() : this.money(value);
  }
  readonly openCount = computed(() =>
    this.stats()
      .filter((x) => !this.isClosed(x.stage))
      .reduce((n, x) => n + x.count, 0),
  );
  initials(name: string | undefined) {
    return (name ?? '?')
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('');
  }
  // ---- drag & drop (any stage to any other) ----
  readonly dragging = signal<SalesDeal | null>(null);
  readonly overStage = signal<string | null>(null);
  canDrop(d: SalesDeal | null, stage: string) {
    return !!d && this.canMove() && this.boardStatus(d) !== stage;
  }
  dragStart(e: DragEvent, d: SalesDeal) {
    this.dragging.set(d);
    e.dataTransfer?.setData('text/plain', d.id);
  }
  dragEnd() {
    this.dragging.set(null);
    this.overStage.set(null);
  }
  dragOver(e: DragEvent, stage: string) {
    if (this.canDrop(this.dragging(), stage)) {
      e.preventDefault();
      this.overStage.set(stage);
    }
  }
  drop(e: DragEvent, stage: string) {
    e.preventDefault();
    const d = this.dragging();
    this.dragEnd();
    if (!d || this.boardStatus(d) === stage) return;
    void this.move(d, stage);
  }

  async move(d: SalesDeal, stage: string, requestId = crypto.randomUUID()) {
    if (!stage || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    this.formError.set('');
    try {
      if (d.kind === 'cold_call')
        await this.api.write('cold-calls/' + d.coldCallId + '/pipeline-status', {
          requestId,
          version: d.version,
          status: stage,
        });
      else
        await this.api.write(
          this.isBrokerage() ? 'leads/' + d.leadId + '/status' : 'pipeline/' + d.id + '/stage',
          {
            requestId,
            version: d.leadVersion,
            [this.isBrokerage() ? 'status' : 'stage']: stage,
          },
        );
      await this.reload();
    } catch (e) {
      this.error.set((e as Error).message);
      this.formError.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  async openForm(d?: SalesDeal) {
    this.editing.set(d ?? null);
    this.dialog.set(true);
    this.formError.set('');
    this.formRequest = crypto.randomUUID();
    this.draft = d
      ? {
          leadId: d.leadId ?? '',
          title: d.title?.en ?? '',
          titleAr: d.title?.ar ?? '',
          type: d.type ?? '',
          value: d.valueMinor === null ? '' : majorAmount(d.valueMinor),
        }
      : { leadId: '', title: '', titleAr: '', type: 'sale', value: '' };
    if (!d) {
      this.optionSearch.set('');
      await this.loadOptions();
    }
  }
  async loadOptions(page = 1) {
    const serial = ++this.optionsSerial;
    this.optionsLoading.set(true);
    try {
      const r = await this.api.get('pipeline/lead-options', {
        page: String(page),
        limit: '100',
        ...(this.optionSearch().trim() ? { q: this.optionSearch().trim() } : {}),
      });
      if (serial === this.optionsSerial) {
        this.leadOptions.set(page === 1 ? r.items : [...this.leadOptions(), ...r.items]);
        this.optionTotal.set(r.total);
        this.optionPage.set(page);
      }
    } catch (e) {
      if (serial === this.optionsSerial) this.formError.set((e as Error).message);
    } finally {
      if (serial === this.optionsSerial) this.optionsLoading.set(false);
    }
  }
  async save() {
    if (this.saving()) return;
    this.saving.set(true);
    this.formError.set('');
    try {
      const d = this.editing();
      const lead = this.leadOptions().find((x) => x.id === this.draft.leadId);
      const existing = d && !this.pending(d);
      if (!['sale', 'lease'].includes(this.draft.type))
        throw Error(this.t('Choose a deal type', 'اختر نوع الفرصة'));
      if (!d && !lead) throw Error(this.t('Choose an available lead', 'اختر عميلًا متاحًا'));
      await this.api.write(existing ? 'pipeline/' + d.id + '/update' : 'pipeline', {
        requestId: this.formRequest,
        title: this.draft.title.trim(),
        ...(this.draft.titleAr.trim() ? { titleAr: this.draft.titleAr.trim() } : {}),
        type: this.draft.type,
        valueMinor: minorAmount(this.draft.value),
        version: d ? (existing ? d.version : d.leadVersion) : lead!.version,
        ...(!existing ? { leadId: d?.leadId ?? lead!.id } : {}),
      });
      this.dialog.set(false);
      await this.reload();
    } catch (e) {
      this.formError.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
}

interface ColdActivity {
  id: string;
  kind: string;
  outcome: string | null;
  notes: string | null;
  followUpAt: string | null;
  details: Record<string, any> | null;
  createdAt: string;
  actor: string | null;
}
interface ColdItem {
  id: string;
  name: string;
  phone: string;
  source: string | null;
  project: string | null;
  outcome: string | null;
  followUpAt: string | null;
  lastCalledAt: string | null;
  pipelineStatus: string | null;
  leadId: string | null;
}
/** What the sidebar shows for one pipeline card. */
export interface SideDetail {
  deal: SalesDeal;
  lead: SalesLead | null;
  cold: ColdItem | null;
  activity: any[];
}
function readView(): 'board' | 'list' {
  try {
    return localStorage.getItem('mujez.pipeline.view') === 'list' ? 'list' : 'board';
  } catch {
    return 'board';
  }
}
function humanize(k: string) {
  const s = k.replace(/^[a-z]+\./, '').replace(/[._]/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
