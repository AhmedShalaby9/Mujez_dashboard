import { RowSelection } from '../../../shared/row-selection';
import { Pager } from '../../../shared/pager';
import { EMBEDDED_PANEL } from '../embedded-panel';
import { PersonPicker } from '../../../shared/person-picker';
import { CompactAmountDirective } from '../../../compact-amount.directive';
import { PhoneInput } from '../../../phone-input';
import { Router, ActivatedRoute } from '@angular/router';
import type { CompanyTask } from '../../../tasks-api.service';
import {
  Component,
  ElementRef,
  HostListener,
  computed,
  inject,
  signal,
  viewChild,
  DestroyRef,
  output,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CompanyUiState } from '../company-ui-state';
import { activityTone } from '../activity-tone';
import { AuthService, ApiError, canCreateLead } from '../../../auth.service';
import {
  SalesApi,
  SALES_STAGES,
  BROKERAGE_LEAD_STATUSES,
  STAGE_NAMES,
  SOURCE_NAMES,
  PICKABLE_SOURCES,
  salesMoney,
  minorAmount,
  majorAmount,
  type SalesLead,
  type SalesActivity,
  type SalesStage,
} from '../../../sales-api.service';
import { InventoryApi } from '../../../inventory-api.service';
import { VoiceNote } from '../../../shared/voice-note';
import { VoiceRecorder, clock } from '../../../shared/voice-recorder';
@Component({
  selector: 'app-leads',
  imports: [Pager, PersonPicker, CompactAmountDirective, PhoneInput, FormsModule, VoiceNote],
  templateUrl: './leads.html',
  styleUrls: [
    '../../admin-shell/admin-ui.scss',
    '../../admin-shell/admin-table.scss',
    '../company-ui.scss',
    '../activity-feed.scss',
    './leads.scss',
  ],
})
export class Leads {
  private readonly ui = inject(CompanyUiState);
  readonly auth = inject(AuthService);
  readonly api = inject(SalesApi);
  private readonly inventory = inject(InventoryApi);
  private readonly destroy = inject(DestroyRef);
  private readonly router = inject(Router, { optional: true });
  private readonly route = inject(ActivatedRoute, { optional: true });
  readonly canReadTasks = computed(
    () => this.auth.user()?.permissions.includes('tasks.read') ?? false,
  );
  readonly canManageTasks = computed(
    () => this.auth.user()?.permissions.includes('tasks.manage') ?? false,
  );
  readonly canSchedule = computed(
    () => this.auth.user()?.permissions.includes('calendar.manage') ?? false,
  );
  /** Schedule: a new calendar meeting with this lead already picked (a task if no calendar access). */
  scheduleMeeting() {
    const id = this.selected()?.id;
    if (!id) return;
    if (!this.canSchedule()) return this.goTasks(true);
    void this.router?.navigate(['/company/calendar'], { queryParams: { new: 'meeting', leadId: id } });
  }
  readonly canMarketing = computed(
    () => this.auth.user()?.permissions.includes('marketing.read') ?? false,
  );
  readonly canProjects = computed(
    () => this.auth.user()?.permissions.includes('projects.read') ?? false,
  );
  /** The lead's project in the page language (falls back to the other one). */
  projectName(l: { project?: { name: { en: string; ar: string } } | null }) {
    const n = l.project?.name;
    if (!n) return '';
    return this.t(n.en || n.ar, n.ar || n.en);
  }
  readonly projects = signal<Array<{ id: string; name: { en: string; ar: string } }>>([]);
  readonly wantTypes = signal<string[]>([]);
  private linkedLead = '';
  readonly campaignOptions = signal<any[]>([]);
  readonly campaignTotal = signal(0);
  campaignPage = 0;
  campaignQuery = '';
  readonly campaignFilter = signal('');
  private campaignSerial = 0;
  readonly linkedTasks = signal<CompanyTask[]>([]);
  readonly linkedTaskTotal = signal(0);
  readonly taskError = signal('');
  readonly taskLoading = signal(false);
  readonly lang = this.ui.lang;
  readonly ar = computed(() => this.lang() === 'ar');
  t(en: string, ar: string) {
    return this.ar() ? ar : en;
  }
  readonly leads = signal<SalesLead[]>([]);
  readonly total = signal(0);
  /** Leads per request (the API's maximum). */
  readonly pageSize = 100;
  readonly page = signal(1);
  readonly search = signal('');
  readonly stageFilter = signal('all');
  readonly archived = signal(false);
  readonly loading = signal(false);
  readonly error = signal('');
  readonly saving = signal(false);
  /** Bulk row checkboxes; distinct from `selected`, which is the open detail drawer. */
  readonly checkedIds = signal<string[]>([]);
  toggleChecked(id: string, checked: boolean) {
    this.checkedIds.update((ids) =>
      checked ? [...new Set([...ids, id])] : ids.filter((x) => x !== id),
    );
  }
  selectAllOnPage(checked: boolean) {
    this.checkedIds.set(checked ? this.leads().map((l) => l.id) : []);
  }
  readonly bulkPanel = signal<'stage' | 'assign' | 'tags' | 'whatsapp' | null>(null);
  readonly bulkBusy = signal(false);
  readonly bulkNotice = signal('');
  readonly bulkStageValue = signal('');
  readonly bulkAssignOwner = signal('');
  readonly bulkTagText = signal('');
  readonly bulkWhatsappMessage = signal('');
  get bulkSelectedLeads() {
    const ids = new Set(this.checkedIds());
    return this.leads().filter((l) => ids.has(l.id));
  }
  private bulkItems() {
    return this.bulkSelectedLeads.map((l) => ({ id: l.id, version: l.version }));
  }
  toggleBulkPanel(panel: 'stage' | 'assign' | 'tags' | 'whatsapp') {
    this.bulkPanel.set(this.bulkPanel() === panel ? null : panel);
  }
  closeBulkPanel() {
    this.bulkPanel.set(null);
  }
  cancelBulk() {
    this.checkedIds.set([]);
    this.bulkPanel.set(null);
  }
  private async runBulk(path: string, body: Record<string, unknown>, closePanel = true) {
    this.bulkBusy.set(true);
    this.error.set('');
    try {
      await this.api.write(path, { items: this.bulkItems(), ...body });
      if (closePanel) {
        this.checkedIds.set([]);
        this.bulkPanel.set(null);
      }
      await this.reload(this.page());
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.bulkBusy.set(false);
    }
  }
  async bulkApplyStage() {
    if (!this.bulkStageValue()) return;
    await (this.isBrokerage()
      ? this.runBulk('leads/bulk/status', { status: this.bulkStageValue() })
      : this.runBulk('leads/bulk/stage', { stage: this.bulkStageValue() }));
    this.bulkStageValue.set('');
  }
  async bulkApplyAssign() {
    if (!this.bulkAssignOwner()) return;
    await this.runBulk('leads/bulk/assign', { ownerId: this.bulkAssignOwner() });
    this.bulkAssignOwner.set('');
  }
  async bulkApplyTags() {
    const tag = this.bulkTagText().trim();
    if (!tag) return;
    await this.runBulk('leads/bulk/tags', { tags: [tag] }, false);
    this.bulkTagText.set('');
  }
  whatsappLink(l: SalesLead) {
    const phone = l.phone.replace(/[^\d]/g, '');
    const text = this.bulkWhatsappMessage().trim();
    return 'https://wa.me/' + phone + (text ? '?text=' + encodeURIComponent(text) : '');
  }
  async copyRows() {
    const rows = this.bulkSelectedLeads
      .map((l) =>
        [
          this.name(l),
          l.phone,
          this.stageNames()[this.leadStage(l)] ?? l.stage,
          l.owner?.name ?? '',
        ].join('\t'),
      )
      .join('\n');
    try {
      await navigator.clipboard.writeText(rows);
      this.bulkNotice.set(
        this.bulkSelectedLeads.length + ' ' + this.t('rows copied', 'صف تم نسخه'),
      );
      setTimeout(() => this.bulkNotice.set(''), 2500);
    } catch {
      this.error.set(this.t('Could not copy to clipboard', 'تعذر النسخ إلى الحافظة'));
    }
  }
  readonly tagAddOpenId = signal<string | null>(null);
  toggleTagAdd(id: string) {
    this.tagAddOpenId.update((cur) => (cur === id ? null : id));
  }
  closeTagAdd() {
    this.tagAddOpenId.set(null);
  }
  @HostListener('document:click', ['$event'])
  onDocumentClickForTagAdd(e: MouseEvent) {
    if (!this.tagAddOpenId()) return;
    if (!(e.target as HTMLElement).closest?.('.tag-add-pick')) this.closeTagAdd();
  }
  @HostListener('document:keydown.escape')
  onEscapeForTagAdd() {
    if (this.tagAddOpenId()) this.closeTagAdd();
    else if (this.menuOpen()) this.menuOpen.set(false);
    else if ((this.selected() || this.detailLoading()) && !this.newOpen() && !this.bulkPanel()) this.closeDrawer();
  }
  async addTag(l: SalesLead, raw: string) {
    const tag = raw.trim();
    if (!tag || l.tags.some((t) => t.toLowerCase() === tag.toLowerCase())) return;
    await this.saveTags(l, [...l.tags, tag]);
  }
  async removeTag(l: SalesLead, tag: string) {
    await this.saveTags(
      l,
      l.tags.filter((t) => t !== tag),
    );
  }
  private async saveTags(l: SalesLead, tags: string[]) {
    try {
      const updated = await this.api.write('leads/' + l.id + '/tags', {
        version: l.version,
        tags,
      });
      this.leads.update((rows) =>
        rows.map((r) =>
          r.id === l.id ? { ...r, tags: updated.tags, version: updated.version } : r,
        ),
      );
      if (this.selected()?.id === l.id)
        this.selected.set({ ...this.selected()!, tags: updated.tags, version: updated.version });
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }
  readonly isBrokerage = computed(() => {
    const user = this.auth.user();
    return (user?.company?.type ?? user?.workspace?.company?.type) === 'brokerage';
  });
  readonly stages = computed(() => (this.isBrokerage() ? BROKERAGE_LEAD_STATUSES : SALES_STAGES));
  readonly stageNames = computed(() => STAGE_NAMES[this.lang()]);
  readonly sources = PICKABLE_SOURCES;
  readonly money = salesMoney;
  readonly canCreate = computed(() => canCreateLead(this.auth.user()));
  readonly canManage = computed(
    () => this.auth.user()?.permissions.includes('leads.manage') ?? false,
  );
  readonly owners = signal<Array<{ id: string; name: string; leadCount: number }>>([]);
  /** A plain sales agent only ever sees their own leads, so the person filter is moot for them. */
  readonly ownScope = computed(() => this.auth.user()?.scope === 'own');
  /** People for the salesperson filter, with how many leads each holds. */
  readonly ownerPeople = computed(() =>
    this.owners().map((o) => ({
      id: o.id,
      name: o.name,
      hint: o.leadCount + ' ' + this.t('leads', 'عميل'),
    })),
  );
  choosePerson(id: string) {
    this.ownerFilter.set(id);
    void this.reload();
  }
  readonly selected = signal<SalesLead | null>(null);
  /** The lime row the drawer belongs to, and the fade after it closes. */
  readonly rowSel = new RowSelection();
  readonly timeline = signal<SalesActivity[]>([]);
  readonly activityTotal = signal(0);
  readonly activityPage = signal(1);
  readonly detailLoading = signal(false);
  readonly detailError = signal('');
  readonly newOpen = signal(false);
  readonly editing = signal<SalesLead | null>(null);
  readonly formError = signal('');
  readonly dupOpen = signal(false);
  readonly duplicates = signal<any[]>([]);
  readonly duplicateId = signal('');
  readonly dupReason = signal('');
  readonly budgetMinFilter = signal('');
  readonly budgetMaxFilter = signal('');
  readonly segmentFilter = signal<'all' | 'res' | 'com'>('all');
  readonly ownerFilter = signal('');
  /** Sales team filter: leads owned by the team's members or its leader. */
  readonly teamFilter = signal('');
  readonly teams = signal<Array<{ id: string; name: string; leadName?: string }>>([]);
  readonly callOutcome = signal('');
  readonly note = signal('');
  readonly reason = signal('');
  readonly actionStage = signal('');
  readonly toast = signal('');
  draft = {
    name: '',
    nameAr: '',
    phone: '',
    email: '',
    segment: '',
    want: '',
    wantAr: '',
    budget: '',
    source: 'manual',
    campaignId: '',
    ownerId: '',
    projectId: '',
    firstComment: '',
  };
  private serial = 0;
  private detailSerial = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private formRequest = crypto.randomUUID();
  private noteRequest = crypto.randomUUID();
  /** Hosted by another page (the pipeline) for its details sidebar only. */
  readonly embedded = inject(EMBEDDED_PANEL, { optional: true }) ?? false;
  /** Embedded: the sidebar closed. */
  readonly closed = output<void>();
  /** Embedded: something was saved (the host refreshes its own list). */
  readonly changed = output<void>();
  constructor() {
    if (this.embedded) {
      void this.loadOwners();
      this.destroy.onDestroy(() => {
        this.detailSerial++;
        this.campaignSerial++;
      });
      return;
    }
    this.campaignFilter.set(this.route?.snapshot.queryParamMap.get('campaignId') ?? '');
    // Top-bar search and "+ New lead" land here as ?q= / ?new=1.
    this.search.set(this.route?.snapshot.queryParamMap.get('q') ?? '');
    void this.reload();
    const sub = this.route?.queryParamMap?.subscribe((p) => {
      const segment = p.get('segment');
      if (['all', 'res', 'com'].includes(segment ?? ''))
        this.segmentFilter.set(segment as 'all' | 'res' | 'com');
      this.ownerFilter.set(p.get('ownerId') ?? '');
      this.teamFilter.set(p.get('teamId') ?? '');
      this.budgetMinFilter.set(p.get('budgetMinMinor') ?? '');
      this.budgetMaxFilter.set(p.get('budgetMaxMinor') ?? '');
      const stage = p.get('stage');
      const brokerageStatus = p.get('leadStatus');
      const activeStage = brokerageStatus || stage;
      if (activeStage && this.stages().includes(activeStage as never))
        this.stageFilter.set(activeStage);
      void this.reload();
      const q = p.get('q');
      if (q !== null && q !== this.search()) {
        this.search.set(q);
        void this.reload();
      }
      // Any value works; the shell sends a timestamp so repeated clicks re-trigger.
      if (p.get('new') && this.canCreate()) this.openNew();
      // ?leadId= (e.g. from a notification) opens that lead, also when the
      // page is already open.
      const linked = p.get('leadId');
      if (linked && linked !== this.linkedLead && /^[0-9a-f-]{36}$/i.test(linked)) {
        this.linkedLead = linked;
        void this.open(linked);
      }
    });
    this.destroy.onDestroy(() => sub?.unsubscribe());
    void this.loadOwners();
    this.destroy.onDestroy(() => {
      this.serial++;
      this.detailSerial++;
      this.campaignSerial++;
      clearTimeout(this.timer);
    });
  }
  async loadOwners() {
    try {
      const r = await this.api.get('leads/options');
      this.owners.set(r.owners);
      this.teams.set(r.teams ?? []);
      this.wantTypes.set(r.wantTypes ?? []);
    } catch (e) {
      this.error.set((e as Error).message);
    }
    if (this.canProjects()) {
      try {
        const r = await this.inventory.get<{
          items: Array<{ id: string; name: { en: string; ar: string } }>;
        }>('projects', { limit: '100', archived: 'active' });
        this.projects.set(r.items);
      } catch {
        /* Project picker stays empty; not fatal to the lead form. */
      }
    }
  }
  async reload(page = 1) {
    if (this.embedded) {
      this.changed.emit();
      return;
    }
    const serial = ++this.serial;
    this.loading.set(true);
    this.error.set('');
    try {
      const q: Record<string, string> = {
        page: String(page),
        limit: String(this.pageSize),
        archived: this.archived() ? 'all' : 'active',
      };
      if (this.segmentFilter() !== 'all') q['segment'] = this.segmentFilter();
      if (this.ownerFilter()) q['ownerIds'] = this.ownerFilter(); // a leader or manager brings their team
      if (this.teamFilter()) q['teamId'] = this.teamFilter();
      if (this.budgetMinFilter()) q['budgetMinMinor'] = this.budgetMinFilter();
      if (this.budgetMaxFilter()) q['budgetMaxMinor'] = this.budgetMaxFilter();
      if (this.campaignFilter()) q['campaignId'] = this.campaignFilter();
      if (this.search().trim()) q['q'] = this.search().trim();
      if (this.stageFilter() !== 'all')
        q[this.isBrokerage() ? 'leadStatus' : 'stage'] = this.stageFilter();
      const r = await this.api.get('leads', q);
      if (serial === this.serial) {
        this.leads.set(r.items);
        this.total.set(r.total);
        this.page.set(page);
      }
    } catch (e) {
      if (serial === this.serial) this.error.set((e as Error).message);
    } finally {
      if (serial === this.serial) this.loading.set(false);
    }
  }
  searchChanged(value: string) {
    this.search.set(value);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.reload(), 250);
  }
  name(l: SalesLead) {
    return l.name[this.lang()];
  }
  want(l: SalesLead) {
    return l.want[this.lang()];
  }
  source(key: string) {
    return SOURCE_NAMES[key]?.[this.ar() ? 1 : 0] ?? key;
  }
  date(s: string) {
    return new Intl.DateTimeFormat(this.ar() ? 'ar-EG-u-nu-latn' : 'en-GB', {
      timeZone: 'Africa/Cairo',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(s));
  }
  async open(id: string) {
    const serial = ++this.detailSerial;
    if (this.rowSel.open() !== id) {
      this.panelTab.set('overview');
      this.compOpen.set(false);
      this.archiveAsk.set(false);
    }
    this.menuOpen.set(false);
    this.rowSel.select(id);
    this.selected.set(null);
    this.detailLoading.set(true);
    this.detailError.set('');
    this.note.set('');
    this.reason.set('');
    this.actionStage.set('');
    this.noteRequest = crypto.randomUUID();
    this.linkedTasks.set([]);
    this.taskError.set('');
    try {
      const [lead, activity] = await Promise.all([
        this.api.get('leads/' + id),
        this.api.get('leads/' + id + '/activities'),
      ]);
      if (serial === this.detailSerial) {
        this.selected.set(lead);
        this.timeline.set(activity.items);
        this.activityTotal.set(activity.total);
        this.activityPage.set(1);
        if (this.canReadTasks()) void this.loadTasks(id, serial);
      }
    } catch (e) {
      if (serial === this.detailSerial) this.detailError.set((e as Error).message);
    } finally {
      if (serial === this.detailSerial) this.detailLoading.set(false);
    }
  }
  async loadTasks(id: string, serial = this.detailSerial) {
    this.taskLoading.set(true);
    this.taskError.set('');
    try {
      const r = await this.api.get('tasks', { leadId: id, status: 'all', limit: '10' });
      if (serial === this.detailSerial) {
        this.linkedTasks.set(r.items);
        this.linkedTaskTotal.set(r.total);
      }
    } catch (e) {
      if (serial === this.detailSerial) this.taskError.set((e as Error).message);
    } finally {
      if (serial === this.detailSerial) this.taskLoading.set(false);
    }
  }
  goTasks(create = false) {
    const id = this.selected()?.id;
    if (id)
      void this.router?.navigate(['/company/tasks'], {
        queryParams: { leadId: id, ...(create ? { new: '1' } : {}) },
      });
  }
  taskStatus(s: string) {
    return (
      (
        {
          open: this.t('Open', 'مفتوحة'),
          done: this.t('Completed', 'مكتملة'),
          cancelled: this.t('Cancelled', 'ملغاة'),
        } as Record<string, string>
      )[s] ?? s
    );
  }
  taskDate(s: string) {
    return new Intl.DateTimeFormat(this.ar() ? 'ar-EG-u-nu-latn' : 'en-GB', {
      timeZone: 'Africa/Cairo',
      dateStyle: 'medium',
    }).format(new Date(s + 'T12:00:00Z'));
  }
  closeDrawer() {
    this.detailSerial++;
    this.rowSel.clear();
    this.selected.set(null);
    this.detailLoading.set(false);
    this.detailError.set('');
    if (this.embedded) this.closed.emit();
  }
  async moreActivity() {
    const l = this.selected();
    if (!l || this.detailLoading()) return;
    const serial = this.detailSerial;
    this.detailLoading.set(true);
    try {
      const page = this.activityPage() + 1;
      const r = await this.api.get('leads/' + l.id + '/activities', { page: String(page) });
      if (serial === this.detailSerial) {
        this.timeline.update((a) => [...a, ...r.items]);
        this.activityTotal.set(r.total);
        this.activityPage.set(page);
      }
    } catch (e) {
      this.detailError.set((e as Error).message);
    } finally {
      if (serial === this.detailSerial) this.detailLoading.set(false);
    }
  }
  readonly tone = activityTone;
  /** An activity split into its title, written comment and detail lines. */
  activityParts(a: SalesActivity) {
    const labels: Record<string, [string, string]> = {
      'task.created': ['Task created', 'تم إنشاء مهمة'],
      'task.updated': ['Task updated', 'تم تعديل مهمة'],
      'task.completed': ['Task completed', 'تم إنجاز مهمة'],
      'task.reopened': ['Task reopened', 'تمت إعادة فتح مهمة'],
      'task.cancelled': ['Task cancelled', 'تم إلغاء مهمة'],
      'task.linked': ['Task linked', 'تم ربط مهمة'],
      'task.unlinked': ['Task unlinked', 'تم فك ربط مهمة'],
      'task.seeded': ['Initial sample task', 'مهمة تجريبية أولية'],
      'lead.routed': ['Lead automatically assigned', 'تم توزيع العميل آلياً'],
      'lead.sla_reassigned': ['SLA reassignment', 'إعادة إسناد بسبب المهلة'],
      'reservation.created': ['Reservation created', 'تم إنشاء حجز'],
      'reservation.confirmed': ['Reservation confirmed', 'تم تأكيد الحجز'],
      'reservation.extended': ['Reservation extended', 'تم تمديد الحجز'],
      'reservation.canceled': ['Reservation canceled', 'تم إلغاء الحجز'],
      'reservation.expired': ['Reservation expired', 'انتهى الحجز'],
      'reservation.converted': ['Reservation converted', 'تم تحويل الحجز'],
      'reservation.seeded': ['Initial sample reservation', 'حجز تجريبي أولي'],
      'contract.updated': ['Draft agreement updated', 'تم تعديل مسودة الاتفاق'],
      'contract.sharing_recorded': ['Manual sharing recorded', 'تم تسجيل مشاركة يدوية'],
      'contract.evidence_attached': ['Contract evidence attached', 'تم إرفاق مستند عقد'],
      'contract.seeded': ['Initial sample draft agreement', 'مسودة اتفاق تجريبية'],
      'commission.calculated': ['Commission calculated', 'تم حساب عمولة'],
      'commission.recalculated': ['Commission recalculated', 'تمت إعادة حساب عمولة'],
      'commission.approved': ['Commission approved', 'تم اعتماد عمولة'],
      'commission.payable': ['Commission recorded payable', 'تم تسجيل عمولة مستحقة'],
      'commission.canceled': ['Commission canceled', 'تم إلغاء عمولة'],
      'commission.seeded': ['Initial sample commission forecast', 'تقدير عمولة تجريبي'],
      'contract.created': ['Draft contract created', 'تم إنشاء مسودة عقد'],
      'contract.signature_recorded': ['External signature recorded', 'تم تسجيل توقيع خارجي'],
      'contract.voided': ['Contract void recorded', 'تم تسجيل إلغاء عقد'],
      'commission.payment_recorded': [
        'External commission payment recorded',
        'تم تسجيل صرف عمولة خارجي',
      ],
      'lead.created': ['Lead created', 'تم إنشاء العميل'],
      'lead.seeded': ['Initial sample lead', 'عميل تجريبي أولي'],
      'lead.updated': ['Lead details updated', 'تم تعديل البيانات'],
      'lead.stage_changed': ['Stage changed', 'تم تغيير المرحلة'],
      'lead.status_changed': ['Lead status changed', 'تم تغيير حالة العميل'],
      'lead.note_added': ['Comment', 'تعليق'],
      'lead.archived': ['Lead archived', 'تمت الأرشفة'],
      'lead.restored': ['Lead restored', 'تمت الاستعادة'],
      'lead.related': ['Related lead added', 'تم ربط عميل'],
      'deal.created': ['Pipeline opportunity created', 'تم إنشاء فرصة'],
      'deal.updated': ['Pipeline opportunity updated', 'تم تعديل الفرصة'],
    };
    const d = a.details;
    const details: string[] = [];
    if (d['from'])
      details.push(
        this.stageNames()[d['from'] as SalesStage] +
          ' → ' +
          this.stageNames()[d['to'] as SalesStage],
      );
    if (d['ownerName']) details.push(d['ownerName']);
    if (d['toUserName'])
      details.push(
        (d['fromUserName'] ?? this.t('Unassigned', 'دون مسؤول')) + ' → ' + d['toUserName'],
      );
    if (d['taskTitle'])
      details.push(d['taskTitle'][this.lang()] + ' · ' + this.taskStatus(d['status']));
    if (d['reason']) details.push(d['reason']);
    return {
      title: labels[a.kind]?.[this.ar() ? 1 : 0] ?? a.kind,
      note: d['note'] ? String(d['note']) : '',
      details,
    };
  }
  openNew(l?: SalesLead) {
    if (!l && !this.canCreate()) return;
    this.editing.set(l ?? null);
    this.draft = l
      ? {
          name: l.name.en,
          nameAr: l.name.ar,
          phone: l.phone,
          email: l.email ?? '',
          segment: l.segment ?? '',
          want: l.want.en,
          wantAr: l.want.ar,
          budget: majorAmount(l.budgetMinor),
          source: l.source,
          campaignId: l.campaign?.id ?? '',
          ownerId: l.owner?.id ?? '',
          projectId: l.project?.id ?? '',
          firstComment: '',
        }
      : {
          name: '',
          nameAr: '',
          phone: '',
          email: '',
          segment: '',
          want: '',
          wantAr: '',
          budget: '',
          source: 'manual',
          campaignId: '',
          ownerId: 'auto',
          projectId: '',
          firstComment: '',
        };
    this.formRequest = crypto.randomUUID();
    this.formError.set('');
    this.dupOpen.set(false);
    this.newOpen.set(true);
    if (this.canMarketing()) void this.loadCampaigns(true);
  }
  closeNew() {
    if (this.saving()) return;
    this.newOpen.set(false);
    this.dupOpen.set(false);
  }
  async submit(mode?: 'create' | 'link') {
    if (this.saving()) return;
    this.saving.set(true);
    this.formError.set('');
    try {
      const current = this.editing();
      const r = await this.api.write(current ? 'leads/' + current.id + '/update' : 'leads', {
        requestId: this.formRequest,
        name: this.draft.name.trim(),
        ...(this.draft.nameAr.trim() ? { nameAr: this.draft.nameAr.trim() } : {}),
        phone: this.draft.phone,
        email: this.draft.email.trim() || null,
        segment: this.draft.segment || null,
        want: this.draft.want.trim(),
        wantAr: this.draft.wantAr.trim() || this.draft.want.trim(),
        budgetMinor: minorAmount(this.draft.budget, true),
        source: this.draft.source,
        ...(this.draft.ownerId === 'auto' && !current
          ? {}
          : { ownerId: this.draft.ownerId || null }),
        ...(this.canMarketing() ? { campaignId: this.draft.campaignId || null } : {}),
        ...(this.canProjects() ? { projectId: this.draft.projectId || null } : {}),
        ...(!current && this.draft.firstComment.trim()
          ? { firstComment: this.draft.firstComment.trim() }
          : {}),
        ...(current ? { version: current.version } : {}),
        ...(mode
          ? {
              duplicateMode: mode,
              duplicateOf: this.duplicateId(),
              reason: this.dupReason().trim(),
            }
          : {}),
      });
      this.newOpen.set(false);
      this.dupOpen.set(false);
      await this.reload();
      await this.open(r.id);
      this.toast.set(this.t('Lead saved', 'تم حفظ العميل'));
    } catch (e) {
      if (e instanceof ApiError && e.details['code'] === 'duplicate_lead') {
        this.duplicates.set(e.details['duplicates'] ?? []);
        this.duplicateId.set(this.duplicates()[0]?.id ?? '');
        this.dupReason.set('');
        this.dupOpen.set(true);
      } else this.formError.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  formChanged() {
    this.formRequest = crypto.randomUUID();
  }
  async loadCampaigns(reset: boolean) {
    const n = ++this.campaignSerial,
      page = reset ? 1 : this.campaignPage + 1;
    try {
      const r = await this.api.get('marketing', {
        status: 'active',
        q: this.campaignQuery,
        page: String(page),
        limit: '50',
      });
      if (n !== this.campaignSerial) return;
      let items = reset ? r.items : [...this.campaignOptions(), ...r.items];
      const current = this.editing()?.campaign;
      if (current && !items.some((c: any) => c.id === current.id))
        items = [...items, { id: current.id, name: current.name, source: this.editing()!.source }];
      this.campaignOptions.set(items);
      this.campaignTotal.set(r.total);
      this.campaignPage = page;
    } catch (e: any) {
      if (n === this.campaignSerial) this.formError.set(e.message);
    }
  }
  campaignChanged() {
    const c = this.campaignOptions().find((c) => c.id === this.draft.campaignId);
    if (c) this.draft.source = c.source;
    this.formChanged();
  }
  sourceChanged() {
    const c = this.campaignOptions().find((c) => c.id === this.draft.campaignId);
    if (c && c.source !== this.draft.source) this.draft.campaignId = '';
    this.formChanged();
  }
  clearCampaignFilter() {
    this.campaignFilter.set('');
    void this.router?.navigate(['/company/leads']);
    void this.reload();
  }
  async useExisting() {
    const id = this.duplicateId();
    if (!id) return;
    this.newOpen.set(false);
    this.dupOpen.set(false);
    await this.open(id);
  }
  async mutate(kind: 'stage' | 'archive' | 'notes', action?: string) {
    const l = this.selected();
    if (!l || this.saving()) return;
    this.saving.set(true);
    this.detailError.set('');
    try {
      await this.api.write('leads/' + l.id + '/' + kind, {
        requestId: kind === 'notes' ? this.noteRequest : crypto.randomUUID(),
        version: l.version,
        ...(kind === 'notes'
          ? {
              note: this.note().trim(),
              kind: this.actKind() === 'meeting' ? 'viewing' : this.actKind(),
              ...(this.actKind() === 'call' && this.callOutcome()
                ? { outcome: this.callOutcome() }
                : {}),
            }
          : kind === 'stage'
            ? {
                stage: this.actionStage(),
                ...(this.reason().trim() ? { reason: this.reason().trim() } : {}),
              }
            : { action, reason: this.reason().trim() }),
      });
      if (kind === 'archive') {
        this.archiveAsk.set(false);
        this.reason.set('');
      }
      await this.reload(this.page());
      await this.open(l.id);
    } catch (e) {
      this.detailError.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  // ---- design helpers ----
  readonly stageColor: Record<string, string> = {
    new: '#C4C4BE',
    attempting: '#E0A24B',
    contacted: '#4FB0C6',
    qualified: '#5B78E5',
    nurturing: '#9B7BD4',
    unresponsive: '#9A9A94',
    viewing: '#D99A28',
    offer: '#8BB33A',
    contract: '#111113',
    won: '#2FA35F',
    lost: '#E2553B',
    unqualified: '#B8564A',
    new_lead: '#C4C4BE',
    call_back: '#E0A24B',
    hot_case: '#E2553B',
    low_budget: '#9A9A94',
    no_answer: '#4FB0C6',
    non_potential: '#9A9A94',
    potential: '#5B78E5',
    resale: '#9B7BD4',
    wrong_number: '#B8564A',
    switched_off: '#4FB0C6',
    whatsapp: '#2FA35F',
    closed_deal: '#2FA35F',
    closed_outside: '#8A8A90',
    eoi: '#8BB33A',
    reserved: '#C27C0E',
    meeting_scheduled: '#D99A28',
    meeting_done: '#2FA35F',
  };
  initials(l: SalesLead) {
    return this.name(l)
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0].toUpperCase())
      .join('');
  }
  ago(iso: string) {
    const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    if (m < 60) return this.t(`${m} min ago`, `منذ ${m} د`);
    if (m < 1440) return this.t(`${Math.round(m / 60)} h ago`, `منذ ${Math.round(m / 60)} س`);
    return this.t(`${Math.round(m / 1440)} d ago`, `منذ ${Math.round(m / 1440)} يوم`);
  }
  segLabel(l: SalesLead) {
    return l.segment === 'com'
      ? this.t('Com', 'تجاري')
      : l.segment === 'res'
        ? this.t('Res', 'سكني')
        : this.t('Not set', 'غير محدد');
  }
  /** Latest recorded note, from the real activity timeline. */
  readonly latestNote = computed(() => {
    const n = this.timeline().find((a) => a.kind === 'lead.note_added');
    return n ? { text: String(n.details['note'] ?? ''), by: n.actor, at: n.at } : null;
  });
  /** "Next step" = the earliest open linked task. */
  readonly nextTask = computed(
    () =>
      [...this.linkedTasks()]
        .filter((t) => t.status === 'open')
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0] ?? null,
  );
  waLink(phone: string) {
    return 'https://wa.me/' + phone.replace(/\D/g, '');
  }
  telLink(phone: string) {
    return 'tel:' + phone.replace(/[^\d+]/g, '');
  }
  /** Activity composer: the API stores notes, so the chosen kind is prefixed to the note text. */
  readonly actKind = signal<'call' | 'whatsapp' | 'meeting' | 'note'>('note');
  // ---- side panel v2: tabs, docked composer, ⋯ menu, archive step ----
  readonly panelTab = signal<'overview' | 'activity' | 'tasks'>('overview');
  readonly compOpen = signal(false);
  readonly menuOpen = signal(false);
  readonly archiveAsk = signal(false);
  readonly leadOutcomes: { key: string; en: string; ar: string; color: string }[] = [
    { key: 'answered', en: 'Answered', ar: 'تم الرد', color: '#8DBA2E' },
    { key: 'no_answer', en: 'No answer', ar: 'لا إجابة', color: '#A1A1A6' },
    { key: 'busy', en: 'Busy', ar: 'مشغول', color: '#E0A23B' },
    { key: 'switched_off', en: 'Switched off', ar: 'مغلق', color: '#7A7A80' },
    { key: 'wrong_number', en: 'Wrong number', ar: 'رقم خاطئ', color: '#E5533D' },
    { key: 'call_back', en: 'Call back requested', ar: 'طلب إعادة اتصال', color: '#E0A23B' },
    { key: 'interested', en: 'Interested', ar: 'مهتم', color: '#4A7BE0' },
    { key: 'not_interested', en: 'Not interested', ar: 'غير مهتم', color: '#B4321F' },
    { key: 'closed_outside', en: 'Closed outside', ar: 'اتقفل برّه', color: '#6B4A10' },
  ];
  /** Glyph in the timeline dot, by activity tone. */
  evIcon(tone: string) {
    return (
      ({ call: '✆', comment: '“', voice: '♪', callback: '◷', assign: '↻', status: '↻', task: '✓' } as Record<string, string>)[tone] ?? '•'
    );
  }
  ini(name: string) {
    return name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase();
  }
  askArchive() {
    this.menuOpen.set(false);
    this.panelTab.set('overview');
    this.reason.set('');
    this.archiveAsk.set(true);
  }
  closeComposer() {
    if (this.voice.recording()) this.voice.cancel();
    this.compOpen.set(false);
  }
  /** Enter logs; Shift+Enter adds a new line. */
  composerEnter(e: KeyboardEvent) {
    if (e.shiftKey) return;
    e.preventDefault();
    void this.logActivity();
  }
  readonly actKinds: Array<['call' | 'whatsapp' | 'meeting' | 'note', string, string]> = [
    ['call', 'Call', 'مكالمة'],
    ['whatsapp', 'WhatsApp', 'واتساب'],
    ['meeting', 'Viewing / meeting', 'معاينة / اجتماع'],
    ['note', 'Comment', 'تعليق'],
  ];
  // ---- voice comments ----
  readonly voice = new VoiceRecorder();
  readonly clock = clock;
  readonly canRecord = VoiceRecorder.supported();
  async startVoice() {
    this.detailError.set('');
    try {
      await this.voice.start();
    } catch {
      this.detailError.set(
        this.t('Allow microphone access to record.', 'اسمح بالوصول للميكروفون للتسجيل.'),
      );
    }
  }
  /** Uploads the recording; the server saves it and its transcript as a comment. */
  async sendVoice() {
    const l = this.selected();
    const r = await this.voice.stop();
    if (!l || !r || this.saving()) return;
    this.saving.set(true);
    this.detailError.set('');
    try {
      const b = new FormData();
      b.append('requestId', crypto.randomUUID());
      b.append('version', String(l.version));
      b.append('durationMs', String(Math.min(r.durationMs, 600000)));
      b.append('file', r.blob, r.fileName);
      await this.auth.request('/api/v1/leads/' + l.id + '/voice-notes', b);
      this.showToast(this.t('Voice note saved', 'تم حفظ الرسالة الصوتية'));
      this.compOpen.set(false);
      this.panelTab.set('activity');
      await this.reload(this.page());
      await this.open(l.id);
    } catch (e) {
      this.detailError.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  voicePath(a: SalesActivity) {
    return '/api/v1/leads/' + this.selected()?.id + '/voice-notes/' + this.voiceId(a) + '/audio';
  }
  voiceId(a: SalesActivity): string | null {
    return ((a as any).details?.voiceNoteId as string) ?? null;
  }
  async logActivity() {
    const text = this.note().trim();
    if (!text) return;
    const k = this.actKinds.find((x) => x[0] === this.actKind())!;

    await this.mutate('notes');
    if (this.detailError()) this.note.set(text);
    else {
      this.note.set('');
      this.callOutcome.set('');
      this.compOpen.set(false);
      this.panelTab.set('activity');
    }
  }
  leadStage(l: SalesLead) {
    return this.isBrokerage() ? (l.brokerageStatus ?? 'new_lead') : l.stage;
  }
  stageIndex(s: string) {
    return this.stages().indexOf(s as never);
  }
  setSegment(s: 'all' | 'res' | 'com') {
    this.segmentFilter.set(s);
    void this.reload();
  }
  showToast(msg: string) {
    this.toast.set(msg);
    setTimeout(() => this.toast.set(''), 3500);
  }

  /** One click sets any status; no stepping or reason required. */
  async setStage(s: string) {
    const l = this.selected();
    if (!l || this.saving() || this.leadStage(l) === s) return;
    if (this.isBrokerage()) {
      this.saving.set(true);
      this.detailError.set('');
      try {
        await this.api.write('leads/' + l.id + '/status', {
          requestId: crypto.randomUUID(),
          version: l.version,
          status: s,
        });
        await this.reload(this.page());
        await this.open(l.id);
      } catch (e) {
        this.detailError.set((e as Error).message);
      } finally {
        this.saving.set(false);
      }
      return;
    }
    this.actionStage.set(s);
    await this.mutate('stage');
  }
}
