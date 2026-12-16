import { CompactAmountDirective } from '../../../compact-amount.directive';
import {
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
  DestroyRef,
} from '@angular/core';
import { EMBEDDED_PANEL } from '../embedded-panel';
import { Leads } from '../leads/leads';
import { ColdCalls } from '../cold-calls/cold-calls';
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
  type SalesStage,
} from '../../../sales-api.service';
/** What the pipeline Filters panel can choose from (GET pipeline/filter-options). */
type PipelineFilterOptions = {
  owners: { id: string; name: string }[];
  teams: { id: string; name: string }[];
  projects: { id: string; name: { en: string; ar: string } }[];
  sources: string[];
  campaigns: { id: string; name: { en: string; ar: string } | string }[];
  unitTypes: string[];
};
@Component({
  selector: 'app-pipeline',
  imports: [CompactAmountDirective, FormsModule, Leads, ColdCalls],
  // The Leads / Cold calls pages render only their sidebar here.
  viewProviders: [{ provide: EMBEDDED_PANEL, useValue: true }],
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
    this.stages()
      .filter((stage) => !this.stageFilter() || stage === this.stageFilter())
      .map((stage) => {
        const items = this.filtered().filter((d) => this.boardStatus(d) === stage);
        const st = this.stats().find((s) => s.stage === stage);
        if (!this.filtering())
          return {
            stage,
            items,
            count: st?.count ?? 0,
            total: st?.saleMinor ?? '0',
            unsetCount: st?.unsetCount ?? 0,
          };
        // Filtered: counted from the loaded cards.
        const sale = items
          .filter((d) => d.type === 'sale' && d.valueMinor)
          .reduce((n, d) => n + BigInt(d.valueMinor!), 0n);
        return {
          stage,
          items,
          count: items.length,
          total: sale.toString(),
          unsetCount: items.filter((d) => d.valueMinor === null).length,
        };
      }),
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

  // ---- filters ----
  /** One status, or '' for all. */
  readonly stageFilter = signal('');
  readonly kindFilter = signal<'all' | 'lead' | 'cold_call'>('all');
  readonly filtered = computed(() => {
    const stage = this.stageFilter(),
      kind = this.kindFilter();
    return this.deals().filter(
      (d) =>
        (!stage || this.boardStatus(d) === stage) &&
        (kind === 'all' || (kind === 'cold_call') === (d.kind === 'cold_call')),
    );
  });
  /** Filters apply to the loaded cards, so the counts follow them. */
  readonly filtering = computed(
    () => !!this.stageFilter() || this.kindFilter() !== 'all' || this.chips().length > 0,
  );

  // ---- server filters (the Filters panel) ----
  /** Applied filters, as sent to the API (budget already in minor units). */
  readonly serverFilters = signal<Record<string, string>>({});
  /** The panel's working copy; budget in EGP as typed. */
  filterDraft: Record<string, string> = {};
  readonly filtersOpen = signal(false);
  readonly filterOptions = signal<PipelineFilterOptions | null>(null);
  readonly idleChoices = [3, 7, 14, 30];
  async openFilters() {
    const f = this.serverFilters();
    this.filterDraft = {
      ...f,
      ...(f['budgetMinMinor'] ? { budgetMin: majorAmount(f['budgetMinMinor']) } : {}),
      ...(f['budgetMaxMinor'] ? { budgetMax: majorAmount(f['budgetMaxMinor']) } : {}),
      ...(f['unassigned'] === 'true' ? { ownerId: 'unassigned' } : {}),
    };
    this.filtersOpen.set(true);
    if (!this.filterOptions())
      try {
        this.filterOptions.set(await this.api.get('pipeline/filter-options'));
      } catch (e) {
        this.error.set((e as Error).message);
      }
  }
  applyFilters() {
    const d = this.filterDraft,
      next: Record<string, string> = {};
    for (const k of [
      'teamId',
      'projectId',
      'source',
      'campaignId',
      'idleDays',
      'followUp',
      'createdFrom',
      'createdTo',
      'unitType',
      'hasDeal',
      'archived',
    ])
      if (d[k]) next[k] = String(d[k]);
    if (d['ownerId'] === 'unassigned') next['unassigned'] = 'true';
    else if (d['ownerId']) next['ownerId'] = d['ownerId'];
    if (d['budgetMin']) next['budgetMinMinor'] = String(minorAmount(String(d['budgetMin'])) ?? '');
    if (d['budgetMax']) next['budgetMaxMinor'] = String(minorAmount(String(d['budgetMax'])) ?? '');
    this.serverFilters.set(next);
    this.filtersOpen.set(false);
    void this.reload();
  }
  removeFilter(key: string) {
    const next = { ...this.serverFilters() };
    delete next[key];
    this.serverFilters.set(next);
    void this.reload();
  }
  clearFilters() {
    this.serverFilters.set({});
    this.filterDraft = {};
    void this.reload();
  }
  /** One chip per applied filter: [key, "Label: value"]. */
  readonly chips = computed(() => {
    const f = this.serverFilters(),
      o = this.filterOptions(),
      name = (list: { id: string; name: any }[] | undefined, id: string) => {
        const n = list?.find((x) => x.id === id)?.name;
        return typeof n === 'string' ? n : n ? this.t(n.en, n.ar || n.en) : id;
      };
    const value: Record<string, (v: string) => string> = {
      ownerId: (v) => name(o?.owners, v),
      unassigned: () => this.t('Unassigned', 'دون مسؤول'),
      teamId: (v) => name(o?.teams, v),
      projectId: (v) => name(o?.projects, v),
      campaignId: (v) => name(o?.campaigns, v),
      idleDays: (v) => this.t(`no activity ${v}+ days`, `بدون نشاط ${v}+ يوم`),
      followUp: (v) =>
        v === 'overdue' ? this.t('overdue', 'متأخرة') : this.t('due today or earlier', 'مستحقة اليوم أو قبل'),
      budgetMinMinor: (v) => salesMoney(v),
      budgetMaxMinor: (v) => salesMoney(v),
      hasDeal: (v) => (v === 'true' ? this.t('with a deal', 'عليه صفقة') : this.t('no deal', 'بدون صفقة')),
      archived: (v) => (v === 'archived' ? this.t('archived only', 'المؤرشف فقط') : this.t('incl. archived', 'مع المؤرشف')),
    };
    const label: Record<string, string> = {
      ownerId: this.t('Salesperson', 'السيلز'),
      unassigned: this.t('Salesperson', 'السيلز'),
      teamId: this.t('Team', 'الفريق'),
      projectId: this.t('Project', 'المشروع'),
      source: this.t('Source', 'المصدر'),
      campaignId: this.t('Campaign', 'الحملة'),
      idleDays: this.t('Idle', 'راكد'),
      followUp: this.t('Follow-up', 'المتابعة'),
      createdFrom: this.t('Created from', 'من تاريخ'),
      createdTo: this.t('Created to', 'إلى تاريخ'),
      unitType: this.t('Unit type', 'نوع الوحدة'),
      budgetMinMinor: this.t('Budget from', 'الميزانية من'),
      budgetMaxMinor: this.t('Budget to', 'الميزانية إلى'),
      hasDeal: this.t('Deal', 'الصفقة'),
      archived: this.t('Archived', 'المؤرشف'),
    };
    return Object.entries(f).map(
      ([k, v]) => [k, `${label[k] ?? k}: ${value[k] ? value[k](v) : v}`] as [string, string],
    );
  });

  // ---- details sidebar: the Leads / Cold calls page's own sidebar ----
  private readonly leadPanel = viewChild(Leads);
  private readonly coldPanel = viewChild(ColdCalls);
  /** Rendered on first use, then reused. */
  readonly leadPanelOn = signal(false);
  readonly coldPanelOn = signal(false);
  private readonly pendingLead = signal<string | null>(null);
  private readonly pendingCold = signal<string | null>(null);
  /** Opens the full, editable sidebar of the lead or cold call behind a card. */
  openItem(d: SalesDeal) {
    if (this.dragging()) return;
    if (d.kind === 'cold_call' && d.coldCallId) {
      this.coldPanelOn.set(true);
      this.pendingCold.set(d.coldCallId);
    } else if (d.leadId) {
      this.leadPanelOn.set(true);
      this.pendingLead.set(d.leadId);
    }
  }
  /** Something was saved in the sidebar: refresh the board quietly. */
  panelChanged() {
    void this.reload();
  }

  constructor() {
    effect(() => {
      const panel = this.leadPanel(),
        id = this.pendingLead();
      if (panel && id) {
        this.pendingLead.set(null);
        untracked(() => void panel.open(id));
      }
    });
    effect(() => {
      const panel = this.coldPanel(),
        id = this.pendingCold();
      if (panel && id) {
        this.pendingCold.set(null);
        untracked(() => void panel.openDetail({ id }));
      }
    });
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
        ...this.serverFilters(),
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

function readView(): 'board' | 'list' {
  try {
    return localStorage.getItem('mujez.pipeline.view') === 'list' ? 'list' : 'board';
  } catch {
    return 'board';
  }
}
