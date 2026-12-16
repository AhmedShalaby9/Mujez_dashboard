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
/** The pipeline filters (as the design's chips). */
type PipeFilters = {
  owners: string[];
  statuses: string[];
  type: 'all' | 'lead' | 'cold_call';
  fu: 'any' | 'overdue' | 'today' | 'week' | 'none';
  idle: number;
  sources: string[];
  projects: string[];
  units: string[];
  /** Budget range in million EGP. */
  bmin: string;
  bmax: string;
  /** Created in the last N days (0 = any time). */
  created: number;
  deal: 'any' | 'yes' | 'no';
  arch: 'active' | 'archived' | 'all';
  team: string;
};
const blankFilters = (): PipeFilters => ({
  owners: [],
  statuses: [],
  type: 'all',
  fu: 'any',
  idle: 0,
  sources: [],
  projects: [],
  units: [],
  bmin: '',
  bmax: '',
  created: 0,
  deal: 'any',
  arch: 'active',
  team: '',
});
/** Always on the bar; the rest come from "More filters". */
const MAIN_FILTERS = ['owner', 'status', 'type', 'fu'];
const EXTRA_FILTERS = ['idle', 'src', 'prj', 'unit', 'budget', 'created', 'deal', 'arch', 'team'];
function readCustomViews(): { name: string; f: PipeFilters }[] {
  try {
    const v = JSON.parse(localStorage.getItem('mujez.pipeline.views') ?? '[]');
    return Array.isArray(v) ? v.map((x) => ({ name: String(x.name), f: { ...blankFilters(), ...x.f } })) : [];
  } catch {
    return [];
  }
}
/** Today in Cairo, YYYY-MM-DD. */
function cairoToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
}
/** What the pipeline filters can choose from (GET pipeline/filter-options). */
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
    this.stages().map((stage) => {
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

  // ---- filters (the Pipeline filters design) ----
  /** Filters apply as they are chosen; the server narrows leads and cold calls. */
  readonly f = signal<PipeFilters>(blankFilters());
  /** The chip whose popover is open, 'more', or null. */
  readonly open = signal<string | null>(null);
  /** Search inside the Salesperson popover. */
  readonly pq = signal('');
  /** Filters added to the bar from "More filters". */
  readonly extra = signal<string[]>([]);
  readonly filterOptions = signal<PipelineFilterOptions | null>(null);
  /** The saved view in use: all, mine, idle, cc, a custom one (c0…), or custom. */
  readonly tab = signal('all');
  readonly customViews = signal<{ name: string; f: PipeFilters }[]>(readCustomViews());
  readonly tabCounts = signal<Record<string, number>>({});
  /** Kept for the board: filtering happens on the server now. */
  readonly filtered = computed(() => this.deals());
  readonly filtering = computed(() => false);
  readonly views = computed(() => {
    const me = this.auth.user()?.id;
    return [
      { key: 'all', label: this.t('All pipeline', 'كل الصفقات'), f: blankFilters() },
      { key: 'mine', label: this.t('My pipeline', 'صفقاتي'), f: { ...blankFilters(), owners: me ? [me] : [] } },
      { key: 'idle', label: this.t('No activity 7+ days', 'بدون نشاط 7 أيام'), f: { ...blankFilters(), idle: 7 } },
      ...(this.isBrokerage()
        ? [
            {
              key: 'cc',
              label: this.t('Cold calls to follow up', 'مكالمات للمتابعة'),
              f: { ...blankFilters(), type: 'cold_call' as const, fu: 'today' as const },
            },
          ]
        : []),
      ...this.customViews().map((v, i) => ({ key: 'c' + i, label: v.name, f: v.f })),
    ];
  });
  setTab(key: string) {
    const v = this.views().find((x) => x.key === key);
    if (!v) return;
    this.f.set(structuredClone(v.f));
    this.tab.set(key);
    this.extra.set([]);
    this.open.set(null);
    void this.reload();
  }
  /** Saves the current filters as a view in this browser. */
  saveView() {
    const n = this.customViews().length + 1;
    const next = [...this.customViews(), { name: this.t('My view ', 'عرضي ') + n, f: structuredClone(this.f()) }];
    this.customViews.set(next);
    try {
      localStorage.setItem('mujez.pipeline.views', JSON.stringify(next));
    } catch {
      /* private mode */
    }
    this.tab.set('c' + (n - 1));
  }
  readonly canSave = computed(() => this.tab() === 'custom' && this.activeKeys().length > 0);
  private setF(patch: Partial<PipeFilters>) {
    this.f.update((f) => ({ ...f, ...patch }));
    this.tab.set('custom');
    void this.reload();
  }
  toggleOpen(key: string) {
    this.open.set(this.open() === key ? null : key);
    this.pq.set('');
  }
  readonly barKeys = computed(() => [
    ...MAIN_FILTERS,
    ...EXTRA_FILTERS.filter((k) => this.extra().includes(k) || this.isActive(k)),
  ]);
  readonly moreKeys = computed(() =>
    EXTRA_FILTERS.filter(
      (k) => !this.barKeys().includes(k) && (k !== 'team' || !!this.filterOptions()?.teams.length),
    ),
  );
  addFilter(key: string) {
    this.extra.update((x) => [...x, key]);
    this.open.set(key);
  }
  filterName(key: string) {
    return {
      owner: this.t('Salesperson', 'المسؤول'),
      status: this.isBrokerage() ? this.t('Status', 'الحالة') : this.t('Stage', 'المرحلة'),
      type: this.t('Type', 'النوع'),
      fu: this.t('Follow-up', 'المتابعة'),
      idle: this.t('No activity for', 'بدون نشاط منذ'),
      src: this.t('Source', 'المصدر'),
      prj: this.t('Project', 'المشروع'),
      unit: this.t('Unit type', 'نوع الوحدة'),
      budget: this.t('Budget', 'الميزانية'),
      created: this.t('Created', 'تاريخ الإنشاء'),
      deal: this.t('Deal', 'الصفقة'),
      arch: this.t('Archived', 'المؤرشف'),
      team: this.t('Team', 'الفريق'),
    }[key]!;
  }
  /** Multi choices, single choices or the budget range. */
  filterKind(key: string): 'multi' | 'single' | 'budget' {
    return key === 'budget' ? 'budget' : ['owner', 'status', 'src', 'prj', 'unit'].includes(key) ? 'multi' : 'single';
  }
  private multiKey(key: string): 'owners' | 'statuses' | 'sources' | 'projects' | 'units' {
    return ({ owner: 'owners', status: 'statuses', src: 'sources', prj: 'projects', unit: 'units' } as const)[
      key as 'owner'
    ];
  }
  /** The options of one filter, each with whether it's chosen. */
  options(key: string): { value: string | number; label: string; on: boolean; dot?: string }[] {
    const f = this.f(),
      o = this.filterOptions(),
      me = this.auth.user()?.id,
      name = (n: any) => (typeof n === 'string' ? n : this.t(n?.en ?? '', n?.ar || n?.en || '')),
      multi = (list: { value: string; label: string; dot?: string }[]) =>
        list.map((x) => ({ ...x, on: (f[this.multiKey(key)] as string[]).includes(x.value) })),
      single = (list: [string | number, string][], current: string | number) =>
        list.map(([value, label]) => ({ value, label, on: current === value }));
    switch (key) {
      case 'owner': {
        const q = this.pq().trim().toLowerCase();
        return multi(
          (o?.owners ?? [])
            .map((u) => ({ value: u.id, label: u.name + (u.id === me ? this.t(' (me)', ' (أنا)') : '') }))
            .filter((x) => !q || x.label.toLowerCase().includes(q)),
        );
      }
      case 'status':
        return multi(this.stages().map((s) => ({ value: s, label: this.stageNames()[s], dot: this.stageColor[s] })));
      case 'src':
        return multi((o?.sources ?? []).map((s) => ({ value: s, label: s })));
      case 'prj':
        return multi((o?.projects ?? []).map((p) => ({ value: p.id, label: name(p.name) })));
      case 'unit':
        return multi((o?.unitTypes ?? []).map((u) => ({ value: u, label: u })));
      case 'type':
        return single(
          [
            ['all', this.t('Leads and cold calls', 'العملاء والمكالمات')],
            ['lead', this.t('Leads only', 'العملاء فقط')],
            ['cold_call', this.t('Cold calls only', 'المكالمات فقط')],
          ],
          f.type,
        );
      case 'fu':
        return single(
          [
            ['any', this.t('Any', 'الكل')],
            ['overdue', this.t('Overdue', 'متأخرة')],
            ['today', this.t('Due today', 'اليوم')],
            ['week', this.t('This week', 'هذا الأسبوع')],
            ['none', this.t('No follow-up', 'بدون متابعة')],
          ],
          f.fu,
        );
      case 'idle':
        return single(
          [
            [0, this.t('Any', 'الكل')],
            [3, this.t('3+ days', '3 أيام أو أكثر')],
            [7, this.t('7+ days', '7 أيام أو أكثر')],
            [14, this.t('14+ days', '14 يومًا أو أكثر')],
            [30, this.t('30+ days', '30 يومًا أو أكثر')],
          ],
          f.idle,
        );
      case 'created':
        return single(
          [
            [0, this.t('Any time', 'أي وقت')],
            [7, this.t('Last 7 days', 'آخر 7 أيام')],
            [30, this.t('Last 30 days', 'آخر 30 يومًا')],
            [90, this.t('Last 90 days', 'آخر 90 يومًا')],
          ],
          f.created,
        );
      case 'deal':
        return single(
          [
            ['any', this.t('Any', 'الكل')],
            ['yes', this.t('Has a deal', 'لديه صفقة')],
            ['no', this.t('No deal yet', 'بدون صفقة')],
          ],
          f.deal,
        );
      case 'arch':
        return single(
          [
            ['active', this.t('Active only', 'النشطة فقط')],
            ['archived', this.t('Archived only', 'المؤرشفة فقط')],
            ['all', this.t('Active and archived', 'النشطة والمؤرشفة')],
          ],
          f.arch,
        );
      case 'team':
        return single([['', this.t('All teams', 'كل الفرق')], ...(o?.teams ?? []).map((t) => [t.id, t.name] as [string, string])], f.team);
    }
    return [];
  }
  pick(key: string, value: string | number) {
    if (this.filterKind(key) === 'multi') {
      const k = this.multiKey(key),
        list = this.f()[k] as string[];
      this.setF({ [k]: list.includes(String(value)) ? list.filter((x) => x !== value) : [...list, String(value)] });
      return;
    }
    const field = ({ type: 'type', fu: 'fu', idle: 'idle', created: 'created', deal: 'deal', arch: 'arch', team: 'team' } as const)[
      key as 'type'
    ];
    this.setF({ [field]: value } as Partial<PipeFilters>);
    this.open.set(null);
  }
  setBudget(edge: 'bmin' | 'bmax', value: string) {
    this.setF({ [edge]: value.replace(/[^\d.]/g, '') });
  }
  clearKey(key: string) {
    const b = blankFilters();
    if (key === 'budget') this.setF({ bmin: '', bmax: '' });
    else if (this.filterKind(key) === 'multi') this.setF({ [this.multiKey(key)]: [] });
    else this.pick(key, (b as any)[({ type: 'type', fu: 'fu', idle: 'idle', created: 'created', deal: 'deal', arch: 'arch', team: 'team' } as any)[key]]);
  }
  clearAll() {
    this.f.set(blankFilters());
    this.tab.set('all');
    this.extra.set([]);
    this.open.set(null);
    void this.reload();
  }
  /** "Salesperson: Omar" style value of a filter, or '' when it's off. */
  filterValue(key: string): string {
    const f = this.f(),
      chosen = (k: string) => this.options(k).filter((o) => o.on),
      many = (k: string, en: string, ar: string) => {
        const c = chosen(k);
        return !c.length ? '' : c.length === 1 ? c[0].label.replace(/ \((me|أنا)\)$/, '') : this.t(`${c.length} ${en}`, `${c.length} ${ar}`);
      };
    switch (key) {
      case 'owner':
        return f.owners.length === 1
          ? (this.filterOptions()?.owners.find((u) => u.id === f.owners[0])?.name ?? '').split(' ')[0]
          : f.owners.length
            ? this.t(`${f.owners.length} people`, `${f.owners.length} أشخاص`)
            : '';
      case 'status':
        return many('status', 'statuses', 'حالات');
      case 'src':
        return many('src', 'sources', 'مصادر');
      case 'prj':
        return many('prj', 'projects', 'مشروعات');
      case 'unit':
        return many('unit', 'types', 'أنواع');
      case 'budget':
        return f.bmin || f.bmax ? `${f.bmin || '0'}–${f.bmax || '∞'}${this.t('M', ' مليون')}` : '';
      case 'type':
        return f.type === 'all' ? '' : f.type === 'lead' ? this.t('Leads', 'عملاء') : this.t('Cold calls', 'مكالمات');
      default: {
        const def = { fu: 'any', idle: 0, created: 0, deal: 'any', arch: 'active', team: '' } as Record<string, string | number>;
        const cur = (f as any)[key];
        return cur === def[key] ? '' : (this.options(key).find((o) => o.on)?.label ?? '');
      }
    }
  }
  isActive(key: string) {
    return !!this.filterValue(key);
  }
  readonly activeKeys = computed(() => [...MAIN_FILTERS, ...EXTRA_FILTERS].filter((k) => this.isActive(k)));
  /** The API query for some filters (budget in millions → minor units). */
  private params(f: PipeFilters): Record<string, string> {
    const p: Record<string, string> = {},
      list = (k: string, v: string[]) => v.length && (p[k] = v.join(','));
    list('ownerIds', f.owners);
    list('leadStatuses', f.statuses);
    list('sources', f.sources);
    list('projectIds', f.projects);
    list('unitTypes', f.units);
    if (f.type !== 'all') p['kind'] = f.type;
    if (f.fu !== 'any') p['followUp'] = f.fu;
    if (f.idle) p['idleDays'] = String(f.idle);
    if (f.bmin) p['budgetMinMinor'] = String(Math.round(Number(f.bmin) * 1e6) * 100);
    if (f.bmax) p['budgetMaxMinor'] = String(Math.round(Number(f.bmax) * 1e6) * 100);
    if (f.created) {
      const d = new Date(cairoToday() + 'T00:00:00Z');
      d.setUTCDate(d.getUTCDate() - f.created);
      p['createdFrom'] = d.toISOString().slice(0, 10);
    }
    if (f.deal !== 'any') p['hasDeal'] = f.deal === 'yes' ? 'true' : 'false';
    if (f.arch !== 'active') p['archived'] = f.arch;
    if (f.team) p['teamId'] = f.team;
    return p;
  }
  private async loadFilterOptions() {
    try {
      this.filterOptions.set(await this.api.get('pipeline/filter-options'));
    } catch {
      /* the chips still work without the lists */
    }
  }
  /** Search and segment, shared by the list and the saved-view counts. */
  private baseParams(): Record<string, string> {
    return {
      ...(this.segmentFilter() !== 'all' ? { segment: this.segmentFilter() } : {}),
      ...(this.q().trim() ? { q: this.q().trim() } : {}),
    };
  }
  private countSerial = 0;
  /** How many each saved view holds (with the same search and segment). */
  private async countViews() {
    const n = ++this.countSerial;
    try {
      const counts = await Promise.all(
        this.views().map(async (v) => {
          const r = await this.api.get('pipeline', { page: '1', limit: '1', ...this.baseParams(), ...this.params(v.f) });
          return [v.key, r?.total ?? 0] as const;
        }),
      );
      if (n === this.countSerial) this.tabCounts.set(Object.fromEntries(counts));
    } catch {
      /* counts are a nice-to-have */
    }
  }
  /** Follow-up of a row: label and colour (Cairo days). */
  followUp(d: SalesDeal): [string, string] {
    if (!d.followUpOn) return [this.t('No follow-up', 'بدون متابعة'), '#6E6E73'];
    const today = cairoToday();
    if (d.followUpOn < today) return [this.t('Overdue', 'متأخرة'), '#B4442F'];
    if (d.followUpOn === today) return [this.t('Due today', 'اليوم'), '#8A5A14'];
    const week = new Date(today + 'T00:00:00Z');
    week.setUTCDate(week.getUTCDate() + 7);
    return d.followUpOn < week.toISOString().slice(0, 10)
      ? [this.t('This week', 'هذا الأسبوع'), '#6E6E73']
      : [d.followUpOn, '#6E6E73'];
  }
  /** "3d idle" / "Active today". */
  idle(d: SalesDeal) {
    if (!d.lastActivityAt) return '';
    const days = Math.floor((Date.now() - new Date(d.lastActivityAt).getTime()) / 86400000);
    return days <= 0 ? this.t('Active today', 'نشط اليوم') : this.t(`${days}d idle`, `${days} يوم بلا نشاط`);
  }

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
    void this.loadFilterOptions();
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
        ...this.baseParams(),
        ...this.params(this.f()),
      });
      if (page === 1) void this.countViews();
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
