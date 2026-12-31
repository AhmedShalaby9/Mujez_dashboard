import { PersonPicker } from '../../../shared/person-picker';
import {
  Component,
  ElementRef,
  HostListener,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DocumentViewer } from '../document-viewer/document-viewer';
import { PhoneInput } from '../../../phone-input';
import { RUNTIME_CONFIG } from '../../../runtime-config';
import { FormsModule } from '@angular/forms';
import { AuthService, officeWorkspace, type User } from '../../../auth.service';
import {
  BrokerageDealsApi,
  type Deal,
  type DealDocument,
  type DealOptions,
  type DealStatus,
  financeNoteText,
  percentToBps,
  bpsToPercent,
} from '../../../brokerage-deals-api.service';
import { DealCommissionsApi, type CommissionEntry } from '../../../deal-commissions-api.service';
import { CompanyUiState } from '../company-ui-state';
import { STAGE_NAMES, salesMoney } from '../../../sales-api.service';
import { compactNumber } from '../../../compact-numbers';

type Upload = { kind: string; fileName: string; mimeType: string; data: string; size?: number };
const empty = () => ({
  leadId: '',
  agentId: '',
  clientName: '',
  clientPhone: '',
  sellingType: 'primary' as 'primary' | 'resale',
  status: 'reservation' as DealStatus,
  developerId: '',
  projectId: '',
  unitValueMinor: '',
  details: {
    unitNumber: '',
    unitType: '',
    developerSalesperson: '',
    developerSalespersonMobile: '',
    area: '',
    finishing: '',
    deliveryYears: '',
    paymentPlanYears: '',
    downPaymentPercent: '',
    expectedContractDate: '',
    reservationPrice: '',
    reservationDate: '',
    tenPercentDate: '',
    sellerOwner: '',
    nationalId: '',
    birthDate: '',
    socialStatus: '',
    jobTitle: '',
    nationality: '',
    email: '',
    livingAddress: '',
    correspondenceAddress: '',
    nationalIdAddress: '',
    comment: '',
  } as Record<string, string>,
  documents: [] as Upload[],
});
@Component({
  selector: 'app-brokerage-deals',
  imports: [PersonPicker, FormsModule, DatePipe, DecimalPipe, RouterLink, PhoneInput, DocumentViewer],
  templateUrl: './deals.html',
  styleUrls: ['../company-ui.scss', './deals.scss', './deals-pager.scss'],
})
export class Deals {
  readonly config = inject(RUNTIME_CONFIG);
  readonly api = inject(BrokerageDealsApi);
  readonly commissionsApi = inject(DealCommissionsApi);
  readonly dealCommissions = signal<CommissionEntry[]>([]);
  readonly auth = inject(AuthService);
  readonly ui = inject(CompanyUiState);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  /** Set on a deal's own page, `deals/:id`. */
  readonly dealId: string | null = this.route.snapshot.params?.['id'] ?? null;
  /** The document open in the viewer. */
  readonly viewing = signal<DealDocument | null>(null);
  readonly ar = computed(() => this.ui.lang() === 'ar');
  readonly isBrokerage = computed(
    () =>
      (this.auth.user()?.company?.type ?? this.auth.user()?.workspace?.company?.type) ===
        'brokerage' && !officeWorkspace(this.auth.user()),
  );
  readonly isSales = computed(
    () => (this.auth.user() as (User & { scope?: string }) | null)?.scope === 'own',
  );
  rows = signal<Deal[]>([]);
  total = signal(0);
  counts = signal<Record<string, number>>({});
  options = signal<DealOptions | null>(null);
  leadOptions = signal<DealOptions['leads']>([]);
  leadSearch = '';
  leadOpen = signal(false);
  private leadSerial = 0;
  private leadTimer?: ReturnType<typeof setTimeout>;
  selected = signal<Deal | null>(null);
  loading = signal(false);
  saving = signal(false);
  error = signal('');
  view = signal<'list' | 'board'>('list');
  /** Statuses to show; empty shows them all. */
  readonly statusFilter = signal<DealStatus[]>([]);
  readonly period = signal<'' | 'month' | 'year' | 'last_year'>('');
  /** Only the signed-in person's own deals. */
  readonly mine = signal(false);
  readonly periods = signal<{ month: number; year: number; lastYear: number }>({
    month: 0,
    year: 0,
    lastYear: 0,
  });
  readonly periodChips = [
    { key: 'month', en: 'This month', ar: 'الشهر ده', count: 'month' },
    { key: 'year', en: 'This year', ar: 'السنة دي', count: 'year' },
    { key: 'last_year', en: 'Last year', ar: 'السنة اللي فاتت', count: 'lastYear' },
  ] as const;
  approval = signal<string>('');
  /** Agent filter, for anyone who sees more than their own deals. */
  agentFilter = signal<string>('');
  search = '';
  page = signal(1);
  /** Rows per page: 25, 50 or 100 (the server's limit is 100). */
  per = signal(25);
  readonly pages = computed(() => Math.max(1, Math.ceil(this.total() / this.per())));
  readonly from = computed(() => (this.total() ? (this.page() - 1) * this.per() + 1 : 0));
  readonly to = computed(() => Math.min(this.total(), this.page() * this.per()));
  readonly nextTo = computed(() => Math.min(this.total(), this.to() + this.per()));
  /** Page buttons: first, last, current ±1 (and the first/last four near the ends), with gaps. */
  readonly pageNums = computed(() => {
    const pages = this.pages(),
      page = Math.min(this.page(), pages);
    const set = new Set([1, pages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages));
    if (page <= 3) [2, 3, 4].forEach((n) => n <= pages && set.add(n));
    if (page >= pages - 2) [pages - 1, pages - 2, pages - 3].forEach((n) => n >= 1 && set.add(n));
    const ns = [...set].sort((a, b) => a - b);
    const out: (number | null)[] = [];
    ns.forEach((n, i) => {
      if (i && n - ns[i - 1] > 1) out.push(null);
      out.push(n);
    });
    return out;
  });
  fmtN(n: number) {
    return n.toLocaleString('en-US');
  }
  goPage(n: number) {
    const p = Math.min(this.pages(), Math.max(1, n));
    if (p === this.page()) return;
    this.page.set(p);
    void this.reload();
    try {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      /* ignore */
    }
  }
  /** 25 → 50 → 100 → 25, keeping the first row on screen. */
  cyclePer() {
    const first = this.from() || 1;
    const n = this.per() === 25 ? 50 : this.per() === 50 ? 100 : 25;
    this.per.set(n);
    this.page.set(Math.max(1, Math.ceil(first / n)));
    void this.reload();
  }
  /** ← / → change the page on the deals list (not while typing or in the wizard). */
  @HostListener('document:keydown', ['$event'])
  pageKeys(e: KeyboardEvent) {
    const t = (e.target as HTMLElement | null)?.tagName;
    if (this.dealId || this.step() > 0 || t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT') return;
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const fwd = (e.key === 'ArrowRight') !== this.ar();
    this.goPage(this.page() + (fwd ? 1 : -1));
  }
  step = signal(0);
  readonly stepDefs = [
    { n: 1, en: 'Client and deal', ar: 'العميل والصفقة', subEn: 'Lead, client, status', subAr: 'العميل والحالة' },
    { n: 2, en: 'Project and unit', ar: 'المشروع والوحدة', subEn: 'Developer, project, unit', subAr: 'المطور والمشروع والوحدة' },
    { n: 3, en: 'Unit, money and reservation', ar: 'الوحدة والمبلغ والحجز', subEn: 'Price, plan, dates', subAr: 'السعر والخطة والتواريخ' },
    { n: 4, en: 'Documents', ar: 'المستندات', subEn: 'At least 1 file', subAr: 'ملف واحد على الأقل' },
    { n: 5, en: 'Review', ar: 'المراجعة', subEn: 'Check and create', subAr: 'راجع وأنشئ' },
  ];
  editing = signal<string | null>(null);
  form = empty();
  rejectReason = '';
  /** The developer's commission (percent text) entered to approve or save a contract. */
  devPct = '';
  /** The percent last filled from a developer's suggestion; typing over it stops refills. */
  private devPctAuto = '';
  devBps() {
    return percentToBps(this.devPct);
  }
  /** What the developer owes at the entered percentage, in minor units. */
  devClaimMinor(unitValueMinor: string | number | null | undefined) {
    const bps = this.devBps();
    const v = Number(unitValueMinor ?? 0);
    return bps && v ? String(Math.round((v * bps) / 10000)) : '';
  }
  /** Saving this form approves a contract: the developer's commission is required. */
  needsDevPct() {
    return !!this.options()?.canApprove && this.form.status === 'contracted';
  }
  inventoryOpen = signal<'developer' | 'project' | null>(null);
  inventoryForm = { name: '', code: '', location: '', segment: 'res', developerId: '' };
  readonly statuses: DealStatus[] = ['eoi', 'reservation', 'contracted', 'cancelled'];
  readonly kinds = ['eoi', 'reservation', 'contract', 'id_copy', 'other'];
  /** Delivery in 0 years: the unit is ready to move into. */
  readyToMove(v: unknown) {
    return v !== null && v !== undefined && String(v).trim() !== '' && Number(v) === 0;
  }
  get detailFields() {
    return [
      ['unitNumber', 'Unit number', 'رقم الوحدة'],
      ['unitType', 'Unit type', 'نوع الوحدة'],
      ['developerSalesperson', 'Developer salesperson', 'مندوب المطوّر'],
      ['developerSalespersonMobile', 'Salesperson mobile', 'هاتف مندوب المطوّر'],
      ['area', 'Area (m²)', 'المساحة (م²)'],
      ['finishing', 'Finishing', 'التشطيب'],
      ['deliveryYears', 'Delivery in years', 'التسليم خلال سنوات'],
      ['paymentPlanYears', 'Payment plan (years)', 'خطة السداد (سنوات)'],
      ['downPaymentPercent', 'Down payment %', 'المقدم %'],
      ['reservationPrice', 'Reservation price', 'سعر الحجز'],
      ['reservationDate', 'Reservation date', 'تاريخ الحجز'],
      ['expectedContractDate', 'Expected contract date', 'تاريخ التعاقد المتوقع'],
      ['tenPercentDate', '10% date', 'تاريخ 10%'],
      ['sellerOwner', 'Seller / owner', 'البائع / المالك'],
      ...this.fields,
    ];
  }
  readonly fields: [string, string, string, string, string][] = [
    ['nationalId', 'National ID', 'الرقم القومي', '14-digit national ID', 'رقم قومي من 14 رقمًا'],
    ['birthDate', 'Birth date', 'تاريخ الميلاد', 'YYYY-MM-DD', 'سنة-شهر-يوم'],
    ['socialStatus', 'Social status', 'الحالة الاجتماعية', 'e.g. Married', 'مثال: متزوج'],
    ['jobTitle', 'Job title', 'الوظيفة', 'e.g. Engineer', 'مثال: مهندس'],
    ['nationality', 'Nationality', 'الجنسية', 'e.g. Egyptian', 'مثال: مصري'],
    ['email', 'Email', 'البريد الإلكتروني', 'name@example.com', 'name@example.com'],
    [
      'livingAddress',
      'Living address',
      'عنوان السكن',
      'Street, building, area',
      'الشارع، المبنى، المنطقة',
    ],
    [
      'correspondenceAddress',
      'Correspondence address',
      'عنوان المراسلة',
      'Street, building, area',
      'الشارع، المبنى، المنطقة',
    ],
    [
      'nationalIdAddress',
      'Address on national ID',
      'عنوان البطاقة',
      'As printed on the ID',
      'كما هو مكتوب بالبطاقة',
    ],
  ];
  constructor() {
    if (this.isBrokerage()) void this.refreshAll();
  }
  readonly financeNoteText = financeNoteText;
  readonly salesMoney = salesMoney;
  initials(name: string) {
    return (name || '')
      .replace(/&/g, '')
      .split(' ')
      .filter(Boolean)
      .map((w) => w[0])
      .slice(0, 2)
      .join('')
      .toUpperCase();
  }
  kindLabel(kind: string) {
    const x: Record<string, [string, string]> = {
      eoi: ['EOI', 'إبداء الاهتمام'],
      reservation: ['Reservation', 'الحجز'],
      contract: ['Contract', 'العقد'],
      id_copy: ['ID copy', 'صورة البطاقة'],
      other: ['Other', 'أخرى'],
    };
    const value = x[kind] ?? [kind, kind];
    return this.t(value[0], value[1]);
  }
  mimeLabel(mime: string) {
    if (mime === 'application/pdf') return 'PDF';
    if (mime === 'image/jpeg') return 'JPG';
    if (mime === 'image/png') return 'PNG';
    return 'DOC';
  }
  t(en: string, ar: string) {
    return this.ar() ? ar : en;
  }
  label(s: string) {
    const x: Record<string, [string, string]> = {
      eoi: ['EOI', 'إبداء اهتمام'],
      contract: ['Contract', 'العقد'],
      reservation: ['Reservation', 'حجز'],
      contracted: ['Contracted', 'تم التعاقد'],
      cancelled: ['Cancelled', 'ملغاة'],
      pending: ['Pending approval', 'بانتظار الموافقة'],
      approved: ['Approved', 'تمت الموافقة'],
      rejected: ['Rejected', 'مرفوضة'],
      primary: ['Primary', 'بيع أول'],
      resale: ['Resale', 'إعادة بيع'],
    };
    const value = x[s] ?? [s, s];
    return this.t(value[0], value[1]);
  }
  readonly deletingDocument = signal(false);
  readonly documentToDelete = signal<DealDocument | null>(null);
  readonly deleteDialog = viewChild<ElementRef<HTMLDialogElement>>('deleteDialog');
  requestDeleteDocument(doc: DealDocument) {
    if (!this.options()?.canApprove || this.deletingDocument()) return;
    this.documentToDelete.set(doc);
    this.deleteDialog()?.nativeElement.showModal();
  }
  closeDeleteDialog() {
    if (this.deletingDocument()) return;
    this.deleteDialog()?.nativeElement.close();
    this.documentToDelete.set(null);
  }
  async deleteDocument(doc: DealDocument) {
    const deal = this.selected();
    if (!deal || !this.options()?.canApprove || this.deletingDocument()) return;
    this.deletingDocument.set(true);
    this.error.set('');
    try {
      await this.api.deleteDocument(deal.id, doc.id, deal.version);
      this.deleteDialog()?.nativeElement.close();
      this.documentToDelete.set(null);
      if (this.viewing()?.id === doc.id) this.viewing.set(null);
      this.selected.set(await this.api.detail(deal.id));
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.deletingDocument.set(false);
    }
  }
  async downloadDocument(dealId: string, doc: { id: string; fileName: string }) {
    this.error.set('');
    try {
      const response = await fetch(this.documentUrl(dealId, doc.id), { credentials: 'include' });
      if (!response.ok) throw new Error(this.t('Document download failed.', 'تعذر تنزيل المستند.'));
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = doc.fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      this.error.set(this.message(e));
    }
  }
  eventLabel(action: string) {
    const x: Record<string, [string, string]> = {
      created: ['Created', 'تم الإنشاء'],
      updated: ['Updated', 'تم التعديل'],
      approved: ['Approved', 'تمت الموافقة'],
      rejected: ['Rejected', 'تم الرفض'],
    };
    const value = x[action] ?? [action, action];
    return this.t(value[0], value[1]);
  }
  count(s: DealStatus) {
    return this.counts()[s] ?? 0;
  }
  /** Every status together, within the other filters. */
  allCount() {
    return this.statuses.reduce((n, s) => n + this.count(s), 0);
  }
  periodCount(key: 'month' | 'year' | 'lastYear') {
    return this.periods()[key];
  }
  readonly myMonth = computed(() => this.mine() && this.period() === 'month');
  toggleMyMonth() {
    const on = !this.myMonth();
    this.mine.set(on);
    this.period.set(on ? 'month' : '');
    this.page.set(1);
    void this.reload();
  }
  togglePeriod(key: 'month' | 'year' | 'last_year') {
    const wasOn = this.period() === key && !this.mine();
    this.mine.set(false);
    this.period.set(wasOn ? '' : key);
    this.page.set(1);
    void this.reload();
  }
  /** Status chips combine: choose one or several. */
  toggleStatus(s: DealStatus) {
    const on = this.statusFilter();
    this.statusFilter.set(on.includes(s) ? on.filter((x) => x !== s) : [...on, s]);
    this.page.set(1);
    void this.reload();
  }
  async refreshAll() {
    try {
      this.options.set(await this.api.options());
      this.leadOptions.set(this.options()?.leads ?? []);
      if (!this.dealId) return await this.reload();
      await this.open(this.dealId);
      const linked = this.route.snapshot.queryParamMap?.get('doc');
      this.viewing.set(this.selected()?.documents?.find((d) => d.id === linked) ?? null);
    } catch (e) {
      this.error.set(this.message(e));
    }
  }
  async reload() {
    // A deal's own page has no list to refresh.
    if (!this.isBrokerage() || this.dealId) return;
    this.loading.set(true);
    this.error.set('');
    try {
      const q: Record<string, string> = { page: String(this.page()), limit: String(this.per()) };
      if (this.statusFilter().length) q['statuses'] = this.statusFilter().join(',');
      if (this.period()) q['period'] = this.period();
      if (this.mine()) q['mine'] = 'true';
      if (this.approval()) q['approval'] = this.approval();
      if (this.agentFilter()) q['agentId'] = this.agentFilter();
      if (this.search.trim()) q['search'] = this.search.trim();
      const r = await this.api.list(q);
      this.rows.set(r.items);
      this.total.set(r.total);
      this.counts.set(r.summary ?? {});
      if (r.periods) this.periods.set(r.periods);
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.loading.set(false);
    }
  }
  filter(status: string) {
    this.statusFilter.set(status ? [status as DealStatus] : []);
    this.page.set(1);
    void this.reload();
  }
  filterAgent(id: string) {
    this.agentFilter.set(id);
    this.page.set(1);
    void this.reload();
  }
  approvalFilter(s: string) {
    this.approval.set(s);
    this.page.set(1);
    void this.reload();
  }
  availableStatuses() {
    const statuses = ['eoi', 'reservation', 'contracted'];
    return this.editing() ? [...statuses, 'cancelled'] : statuses;
  }
  projectName(id: string) {
    return this.options()?.projects.find((p) => p.id === id)?.name ?? '—';
  }
  leadName(id: string) {
    return this.leadOptions().find((p) => p.id === id)?.name ?? '—';
  }
  leadPhone(id: string) {
    return this.leadOptions().find((p) => p.id === id)?.phone ?? '';
  }
  /** unitValueMinor is EGP minor units (×100); the input shows plain EGP. */
  get unitValueEgp() {
    return this.form.unitValueMinor ? String(Number(this.form.unitValueMinor) / 100) : '';
  }
  set unitValueEgp(v: string) {
    const n = Number(v);
    this.form.unitValueMinor = v && n > 0 ? String(Math.round(n * 100)) : '';
  }
  agentName(id: string) {
    return this.options()?.agents.find((p) => p.id === id)?.name ?? '—';
  }
  projects() {
    return (this.options()?.projects ?? []).filter((p) => p.developerId === this.form.developerId);
  }
  developerSuggestion() {
    return this.options()?.developers.find((d) => d.id === this.form.developerId);
  }
  /** New developer picked: clear the project and fill the suggested commission unless one was typed. */
  chooseDeveloper() {
    this.form.projectId = '';
    const bps = this.developerSuggestion()?.suggestedCommissionBps;
    if (bps && (!this.devPct || this.devPct === this.devPctAuto)) {
      this.devPct = this.devPctAuto = bpsToPercent(bps);
    }
  }
  devPctSuggestionNote() {
    const d = this.developerSuggestion();
    if (!d?.suggestedCommissionBps || this.devPct !== bpsToPercent(d.suggestedCommissionBps)) return '';
    return d.suggestedCommissionSource === 'agreement'
      ? this.t("From Finance's agreement with this developer.", 'من اتفاقية الماليات مع هذا المطوّر.')
      : this.t('The rate used on the last deal with this developer.', 'النسبة المستخدمة في آخر صفقة مع هذا المطوّر.');
  }
  /** The picked cold call's phone already has a lead: the deal goes on that lead. */
  pickedExistingLead() {
    const l = this.leadOptions().find((x) => x.id === this.form.leadId);
    return l?.kind === 'cold_call' ? (l.existingLead ?? null) : null;
  }
  chooseLead() {
    const l = this.leadOptions().find((x) => x.id === this.form.leadId);
    if (l && this.isSales()) this.form.agentId = this.auth.user()?.id ?? '';
  }
  readonly leadPickerEl = viewChild<ElementRef<HTMLElement>>('leadPicker');
  toggleLeadPicker() {
    this.leadOpen.update((v) => !v);
  }
  closeLeadPicker() {
    this.leadOpen.set(false);
  }
  /** No backdrop: that would block scrolling the rest of the wizard while the panel is open. */
  @HostListener('document:click', ['$event'])
  onDocumentClickForLeadPicker(e: MouseEvent) {
    if (!this.leadOpen()) return;
    const el = this.leadPickerEl()?.nativeElement;
    if (el && !el.contains(e.target as Node)) this.closeLeadPicker();
  }
  @HostListener('document:keydown.escape')
  onEscapeForLeadPicker() {
    if (this.leadOpen()) this.closeLeadPicker();
  }
  pickLead(id: string) {
    this.form.leadId = id;
    this.chooseLead();
    this.leadOpen.set(false);
  }
  /** The picked client is a cold call on the Pipeline, not a lead yet. */
  pickedColdCall() {
    return this.leadOptions().find((x) => x.id === this.form.leadId)?.kind === 'cold_call';
  }
  pipelineLabel(status?: string) {
    const names = STAGE_NAMES[this.ar() ? 'ar' : 'en'] as Record<string, string>;
    return (status && names[status]) || (status ?? '');
  }
  copyLead() {
    const l = this.leadOptions().find((x) => x.id === this.form.leadId);
    if (l) {
      this.form.clientName = l.name;
      this.form.clientPhone = l.phone;
    }
  }
  newDeal() {
    this.form = empty();
    this.devPct = this.devPctAuto = '';
    this.leadSearch = '';
    void this.loadLeads('');
    this.selected.set(null);
    if (this.isSales()) this.form.agentId = this.auth.user()?.id ?? '';
    this.editing.set(null);
    this.resetWizard();
    this.step.set(1);
    this.error.set('');
  }
  closeWizard() {
    if (this.saving()) return;
    this.step.set(0);
    this.done.set(null);
    this.error.set('');
  }
  show(id: string) {
    return this.router.navigate(['/company/deals', id]);
  }
  documentUrl(dealId: string, documentId: string) {
    return this.config.apiUrl + '/api/v1/brokerage/deals/' + dealId + '/documents/' + documentId;
  }
  documentLink(dealId: string, documentId: string) {
    const path = this.router.serializeUrl(
      this.router.createUrlTree(['/company/deals', dealId], { queryParams: { doc: documentId } }),
    );
    return location.origin + path;
  }
  /** Deal-details page: active tab, reject-reason composer, national ID reveal. */
  readonly tab = signal<'over' | 'client' | 'files' | 'hist'>('over');
  readonly rejOpen = signal(false);
  readonly nidShown = signal(false);
  async open(id: string) {
    this.dealCommissions.set([]);
    this.tab.set('over');
    this.rejOpen.set(false);
    this.nidShown.set(false);
    try {
      const d = await this.api.detail(id);
      this.selected.set(d);
      this.devPct = bpsToPercent(d.developerCommissionBps ?? d.suggestedDeveloperCommissionBps);
      this.error.set('');
    } catch (e) {
      this.error.set(this.message(e));
    }
    try {
      this.dealCommissions.set((await this.commissionsApi.list({ dealId: id })).items);
    } catch {
      /* commission status is a nice-to-have on this panel; the deal itself already loaded */
    }
  }
  /** Status / approval pill colors, matched to the design: [background, text]. */
  private readonly STATUS_COLORS: Record<string, [string, string]> = {
    eoi: ['#E3ECF8', '#1F4E8C'],
    reservation: ['#FDF3DC', '#8A5A14'],
    contracted: ['#EEF6DA', '#2F4A0A'],
    cancelled: ['#F8E1DC', '#9A3422'],
    pending: ['#FDF3DC', '#8A5A14'],
    approved: ['#EEF6DA', '#2F4A0A'],
    rejected: ['#F8E1DC', '#9A3422'],
  };
  pillColor(s: string) {
    return this.STATUS_COLORS[s] ?? ['#F1F1ED', '#45454A'];
  }
  fmtDate(v?: string | null) {
    if (!v) return '—';
    try {
      return new Intl.DateTimeFormat(this.ar() ? 'ar-EG-u-nu-latn' : 'en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(new Date(v));
    } catch {
      return v;
    }
  }
  fmtDateTime(v?: string | null) {
    if (!v) return '—';
    try {
      return (
        this.fmtDate(v) +
        ' · ' +
        new Intl.DateTimeFormat(this.ar() ? 'ar-EG-u-nu-latn' : 'en-GB', {
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(v))
      );
    } catch {
      return v;
    }
  }
  /** Plain, non-compact "EGP 14,800,000" form, for the exact figure under the
   * compact stat value. */
  fullMoney(minor?: string | null) {
    const value = Number(minor);
    if (minor == null || minor === '' || !Number.isFinite(value)) return '—';
    const n = (value / 100).toLocaleString('en-US');
    return this.ar() ? `${n} ج.م` : `EGP ${n}`;
  }
  /** Rounded "EGP 8.34m" headline form; unlike salesMoney()/compactMoney(),
   * which keep every minor-unit digit (so large amounts come out as long as
   * the full number and overflow the stat tile), this always rounds to 2
   * decimal places. */
  roundedMoney(minor?: string | null) {
    const value = Number(minor);
    if (minor == null || minor === '' || !Number.isFinite(value)) return '—';
    return (this.ar() ? '' : 'EGP ') + compactNumber(value / 100) + (this.ar() ? ' ج.م' : '');
  }
  downPaymentMinor(d: Deal) {
    const pct = Number(d.details['downPaymentPercent']) || 0;
    const value = Number(d.unitValueMinor) || 0;
    return Math.round((value * pct) / 100);
  }
  /** The 3-step EOI / Reservation / Contract tracker at the top of the page. */
  stageSteps(d: Deal) {
    const canc = d.status === 'cancelled';
    const stepN = d.status === 'eoi' ? 0 : d.status === 'reservation' ? 1 : 2;
    const resDate = this.fmtDate(d.details['reservationDate']);
    const rows: [string, string][] = [
      [this.t('EOI', 'إبداء اهتمام'), resDate],
      [this.t('Reservation', 'الحجز'), d.status === 'eoi' ? this.t('not yet', 'لم يتم') : resDate],
      [
        this.t('Contract', 'العقد'),
        d.contractedAt
          ? this.fmtDate(d.contractedAt)
          : canc
            ? this.t('cancelled', 'ملغاة')
            : this.t('expected ', 'متوقع ') + this.fmtDate(d.details['expectedContractDate']),
      ],
    ];
    return rows.map((g, k) => {
      const done = canc ? k <= 1 : k < stepN || (k === stepN && d.status === 'contracted');
      const cur = !canc && k === stepN && d.status !== 'contracted';
      return {
        n: done ? '✓' : String(k + 1),
        label: g[0],
        sub: g[1],
        bg: done ? '#111113' : cur ? '#C8F169' : '#fff',
        fg: done ? '#C8F169' : '#111113',
        bd: done || cur ? '#111113' : '#D6D6D0',
        lc: done || cur ? '#111113' : '#8A8A90',
        line: k < 2,
        lineC: (canc ? k < 1 : k < stepN) ? '#111113' : '#D6D6D0',
      };
    });
  }
  /** Status/finance banners shown under the header card. */
  banners(d: Deal) {
    const canApprove = !!this.options()?.canApprove;
    const edited =
      d.approvedVersion != null && d.version > d.approvedVersion && d.approvalStatus === 'approved';
    return [
      d.status === 'cancelled'
        ? {
            bg: '#F8E1DC',
            fg: '#9A3422',
            t: this.t('Deal cancelled', 'الصفقة ملغاة'),
            d: d.financeReversedAt
              ? this.t(
                  `Finance reversed ${this.fmtDateTime(d.financeReversedAt)}. Commissions on this deal were reversed.`,
                  `تم عكس القيود المالية ${this.fmtDateTime(d.financeReversedAt)}. وتم عكس عمولات الصفقة.`,
                )
              : this.t(
                  'Commissions on this deal were reversed.',
                  'تم عكس عمولات الصفقة.',
                ),
          }
        : null,
      d.approvalStatus === 'rejected' && d.rejectionReason
        ? {
            bg: '#F8E1DC',
            fg: '#9A3422',
            t: this.t('Rejected', 'مرفوضة'),
            d: d.rejectionReason,
          }
        : null,
      d.approvalStatus === 'pending'
        ? {
            bg: '#FDF3DC',
            fg: '#8A5A14',
            t: canApprove
              ? this.t('Waiting for your approval', 'بانتظار اعتمادك')
              : this.t('Waiting for Sales Admin approval', 'بانتظار اعتماد مسؤول المبيعات'),
            d: this.t(
              `Submitted by ${d.agent} · version ${d.version}`,
              `أرسلها ${d.agent} · النسخة ${d.version}`,
            ),
          }
        : null,
      edited
        ? {
            bg: '#E3ECF8',
            fg: '#1F4E8C',
            t: this.t(
              `Edited after approval · now v${d.version}`,
              `تم التعديل بعد الاعتماد · النسخة ${d.version}`,
            ),
            d: this.t(
              `Reports and commissions still use approved v${d.approvedVersion}. See History for what changed.`,
              `التقارير والعمولات ما زالت تعتمد النسخة ${d.approvedVersion}. راجع السجل لمعرفة ما تغيّر.`,
            ),
          }
        : null,
      canApprove && d.financeNote
        ? {
            bg: '#FDF3DC',
            fg: '#8A5A14',
            t: this.t('Finance note', 'ملاحظة مالية'),
            d: this.financeNoteText(d.financeNote, this.t.bind(this)),
          }
        : null,
    ].filter((b): b is { bg: string; fg: string; t: string; d: string } => !!b);
  }
  maskedNid(v: string) {
    if (!v) return '—';
    return this.nidShown() ? v : v.slice(0, 1) + ' •••••••••• ' + v.slice(-3);
  }
  telLink(phone: string) {
    return 'tel:' + phone.replace(/[^+\d]/g, '');
  }
  waLink(phone: string) {
    return 'https://wa.me/' + phone.replace(/[^\d]/g, '');
  }
  /** Who created / approved the deal, resolved from people we already know by
   * name; falls back to a generic role label (they're usually an owner or
   * Sales Admin, not one of the agents this view otherwise lists). */
  personName(userId: string | null) {
    if (!userId) return '—';
    if (userId === this.selected()?.agentId) return this.selected()?.agent ?? '—';
    const agent = this.options()?.agents.find((a) => a.id === userId);
    if (agent) return agent.name;
    return this.t('Company admin / Sales Admin', 'مالك الشركة / مسؤول المبيعات');
  }
  /** Jump straight to the Documents step of the edit wizard, to upload or
   * replace a file without re-entering the rest of the deal. */
  openFilesStep() {
    if (!this.selected()) return;
    this.editDeal();
    while (this.step() < 4) {
      const at = this.step();
      this.next();
      if (this.step() === at) break;
    }
  }
  /** Finance staff read deals but don't create or edit them. */
  canWrite() {
    return !!this.auth.user()?.permissions?.includes('leads.manage');
  }
  canConvert(d: Deal) {
    return (
      (d.status === 'eoi' || d.status === 'reservation') &&
      !!this.auth.user()?.permissions?.includes('leads.manage')
    );
  }
  /** Open the editor as a contract, stopping at the first step that still needs
   * something; normally that is the documents step. */
  convertToContract() {
    if (!this.selected()) return;
    this.editDeal();
    this.form.status = 'contracted';
    while (this.step() < 4) {
      const at = this.step();
      this.next();
      if (this.step() === at) break;
    }
  }
  /** Moving to contracted needs a contract file, new or already on the deal. */
  contractMissing() {
    if (this.form.status !== 'contracted') return false;
    const saved = this.editing() ? this.selected() : null;
    if (saved?.status === 'contracted') return false;
    return ![...this.form.documents, ...(saved?.documents ?? [])].some(
      (d) => d.kind === 'contract',
    );
  }
  editDeal() {
    const d = this.selected();
    if (!d) return;
    this.leadOptions.set([
      { id: d.leadId, name: d.lead, phone: '', ownerId: d.agentId },
      ...this.leadOptions().filter((l) => l.id !== d.leadId),
    ]);
    this.form = {
      leadId: d.leadId,
      agentId: d.agentId,
      clientName: d.clientName,
      clientPhone: d.clientPhone,
      sellingType: d.sellingType,
      status: d.status,
      developerId: d.developerId,
      projectId: d.projectId,
      unitValueMinor: d.unitValueMinor ?? '',
      details: { ...empty().details, ...d.details },
      documents: [],
    };
    this.devPct = this.devPctAuto = d.developerCommissionBps
      ? bpsToPercent(d.developerCommissionBps)
      : '';
    this.editing.set(d.id);
    this.resetWizard();
    this.step.set(1);
    this.error.set('');
  }
  searchLeads(value: string) {
    if (this.leadTimer) clearTimeout(this.leadTimer);
    this.leadTimer = setTimeout(() => void this.loadLeads(value), 250);
  }
  async loadLeads(value: string) {
    const serial = ++this.leadSerial;
    try {
      const rows = await this.api.leads(value);
      if (serial !== this.leadSerial) return;
      const selected = this.leadOptions().find((l) => l.id === this.form.leadId);
      this.leadOptions.set(
        selected && !rows.some((l) => l.id === selected.id) ? [selected, ...rows] : rows,
      );
    } catch (e) {
      if (serial === this.leadSerial) this.error.set(this.message(e));
    }
  }
  next() {
    this.error.set('');
    const n = this.step();
    if (n === 1 && this.form.sellingType === 'resale' && this.form.status === 'eoi')
      this.form.status = 'reservation';
    if (this.stepBad(n)) {
      this.tried.set(true);
      return;
    }
    this.tried.set(false);
    this.step.update((x) => Math.min(x + 1, 5));
  }
  back() {
    this.error.set('');
    this.tried.set(false);
    this.step.update((x) => Math.max(1, x - 1));
  }
  /** The stepper nav only ever jumps backward; each forward step is gated by next()'s validation. */
  goToStep(n: number) {
    if (n < this.step()) {
      this.error.set('');
      this.tried.set(false);
      this.serr.set(null);
      this.step.set(n);
    }
  }
  async addFiles(event: Event, kind: string) {
    const input = event.target as HTMLInputElement;
    await this.takeFiles(Array.from(input.files ?? []), kind);
    input.value = '';
  }
  /** Adds picked or dropped files; too large or the wrong type stay listed with the reason. */
  async takeFiles(files: File[], kind: string) {
    const ok = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'image/png',
      'image/jpeg',
    ];
    for (const f of files) {
      if (!ok.includes(f.type)) {
        this.rejected.update((r) => [...r, { kind, fileName: f.name, size: f.size, err: 'type' }]);
        continue;
      }
      if (f.size > 5242880) {
        this.rejected.update((r) => [...r, { kind, fileName: f.name, size: f.size, err: 'size' }]);
        continue;
      }
      // Shown as a loading row until the file is read and attached.
      const row = { kind, fileName: f.name, size: f.size };
      this.reading.update((r) => [...r, row]);
      try {
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(f);
        });
        this.form.documents.push({ kind, fileName: f.name, mimeType: f.type, data, size: f.size });
      } catch {
        this.rejected.update((r) => [...r, { kind, fileName: f.name, size: f.size, err: 'read' }]);
      } finally {
        this.reading.update((r) => r.filter((x) => x !== row));
      }
    }
    this.serr.set(null);
  }
  dropFiles(e: DragEvent) {
    e.preventDefault();
    this.dragging.set(false);
    void this.takeFiles(Array.from(e.dataTransfer?.files ?? []), this.nextKind());
  }
  removeFile(index: number) {
    this.form.documents.splice(index, 1);
    if (this.serr() === 'mismatch') this.serr.set(null);
  }
  removeRejected(index: number) {
    this.rejected.update((r) => r.filter((_, i) => i !== index));
  }
  async save() {
    if (this.saving()) return;
    this.saving.set(true);
    this.serr.set(null);
    this.error.set('');
    try {
      const id = this.editing();
      const body: Record<string, unknown> = {
        ...this.form,
        details: this.form.details,
        documents: this.form.documents.map(({ size: _size, ...d }) => d),
      };
      if (this.needsDevPct()) {
        const bps = this.devBps();
        if (!bps) {
          this.error.set(
            this.t(
              'Enter the developer commission percentage to save this contract.',
              'أدخل نسبة عمولة المطوّر لحفظ هذا العقد.',
            ),
          );
          return;
        }
        body['developerCommissionBps'] = bps;
      }
      if (id) {
        body['version'] = this.selected()!.version;
      }
      if (this.pickedColdCall()) {
        body['coldCallId'] = this.form.leadId;
        delete body['leadId'];
      }
      this.savingPhase.set(this.form.documents.length ? 'upload' : 'save');
      const phase = setTimeout(() => this.savingPhase.set('save'), 900);
      let r: Deal;
      try {
        r = await this.api.save(body, id ?? undefined);
      } finally {
        clearTimeout(phase);
        this.savingPhase.set(null);
      }
      this.doneColdCall = this.pickedColdCall();
      this.doneExisting = this.pickedExistingLead()?.name ?? null;
      this.doneFiles = this.form.documents.length + (id ? (this.selected()?.documents?.length ?? 0) : 0);
      this.done.set(r);
      void this.reload();
    } catch (e) {
      const m = this.message(e);
      const kind = this.serverErrorKind(e, m);
      if (kind) this.serr.set(kind);
      else this.error.set(m);
    } finally {
      this.saving.set(false);
    }
  }
  async decide(decision: 'approved' | 'rejected') {
    const d = this.selected();
    if (!d) return;
    this.saving.set(true);
    this.error.set('');
    try {
      if (decision === 'rejected' && !this.rejectReason.trim()) {
        this.error.set(this.t('Enter a rejection reason.', 'اكتب سبب الرفض.'));
        return;
      }
      const bps = this.devBps();
      if (decision === 'approved' && d.status === 'contracted' && !bps) {
        this.error.set(
          this.t(
            'Enter the developer commission percentage to approve this contract.',
            'أدخل نسبة عمولة المطوّر لاعتماد هذا العقد.',
          ),
        );
        return;
      }
      await this.api.decide(
        d.id,
        d.version,
        decision,
        decision === 'rejected' ? this.rejectReason.trim() : undefined,
        decision === 'approved' ? (bps ?? undefined) : undefined,
      );
      this.rejectReason = '';
      await this.open(d.id);
      await this.reload();
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.saving.set(false);
    }
  }
  async createInventory() {
    this.saving.set(true);
    this.error.set('');
    try {
      if (this.inventoryOpen() === 'developer') {
        await this.api.createDeveloper(this.inventoryForm.name);
      } else {
        await this.api.createProject(this.inventoryForm);
      }
      this.options.set(await this.api.options());
      this.inventoryOpen.set(null);
      this.inventoryForm = { name: '', code: '', location: '', segment: 'res', developerId: '' };
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.saving.set(false);
    }
  }

  // ---------- New deal wizard (redesign) ----------
  /** The saved deal: the wizard shows its result screen. */
  readonly done = signal<Deal | null>(null);
  doneColdCall = false;
  doneExisting: string | null = null;
  doneFiles = 0;
  /** Continue was pressed on a step with problems: show the field errors. */
  readonly tried = signal(false);
  /** Save failed for a reason with its own screen. */
  readonly serr = signal<'storage' | 'archived' | 'mismatch' | 'offline' | null>(null);
  readonly savingPhase = signal<'upload' | 'save' | null>(null);
  readonly buyerOpen = signal(false);
  readonly utOpen = signal(false);
  utq = '';
  readonly adding = signal<'dev' | 'proj' | null>(null);
  newName = '';
  newLoc = '';
  readonly nextKind = signal('reservation');
  readonly dragging = signal(false);
  readonly rejected = signal<{ kind: string; fileName: string; size: number; err: 'size' | 'type' | 'read' }[]>([]);
  /** Files being read and attached right now (a spinner row each). */
  readonly reading = signal<{ kind: string; fileName: string; size: number }[]>([]);
  private resetWizard() {
    this.done.set(null);
    this.tried.set(false);
    this.serr.set(null);
    this.buyerOpen.set(
      this.fields.some(([k]) => String(this.form.details[k] ?? '').trim() !== ''),
    );
    this.utOpen.set(false);
    this.utq = '';
    this.adding.set(null);
    this.newName = this.newLoc = '';
    this.nextKind.set(this.form.status === 'contracted' ? 'contract' : 'reservation');
    this.rejected.set([]);
  }
  readonly approver = computed(() => !!this.options()?.canApprove);
  /** Saving waits for approval: a contract by a non-approver, or resubmitting an edit. */
  pending() {
    return this.form.status === 'contracted' ? !this.approver() : false;
  }
  private digits(v: unknown) {
    return String(v ?? '').replace(/\D/g, '');
  }
  private num(v: unknown) {
    const t = String(v ?? '').trim();
    return t === '' ? NaN : Number(t);
  }
  /** Field problems per step; a true value blocks Continue. */
  problems(n: number): Record<string, boolean> {
    const f = this.form,
      d = f.details;
    if (n === 1)
      return {
        src: !f.leadId,
        c: f.clientName.trim().length < 2 || f.clientName.trim().length > 200,
        ph: !/^\+[1-9][0-9]{7,14}$/.test(f.clientPhone),
        ag: !f.agentId,
      };
    if (n === 2)
      return {
        dev: !f.developerId,
        proj: !f.projectId,
        dsn: !String(d['developerSalesperson'] ?? '').trim(),
        dsp: !String(d['developerSalespersonMobile'] ?? '').trim(),
      };
    if (n === 3) {
      const dp = this.num(d['downPaymentPercent']);
      return {
        pr: !(Number(f.unitValueMinor) > 0),
        area: !(this.num(d['area']) > 0),
        fin: !String(d['finishing'] ?? '').trim(),
        dly: !(this.num(d['deliveryYears']) >= 0),
        ply: !(this.num(d['paymentPlanYears']) >= 0),
        dp: !(dp >= 0 && dp <= 100),
        dc: this.needsDevPct() && !this.devBps(),
        ecd: !d['expectedContractDate'],
        resP: !(this.num(d['reservationPrice']) > 0),
        resD: !d['reservationDate'],
        seller: f.sellingType === 'resale' && !String(d['sellerOwner'] ?? '').trim(),
      };
    }
    if (n === 4)
      return {
        none: this.fileCount() < 1,
        contract: this.contractMissing(),
        bad: this.rejected().length > 0,
        busy: this.reading().length > 0,
        limit: this.form.documents.length > 10 || this.newMb() > 10,
      };
    return {};
  }
  stepBad(n: number) {
    return Object.values(this.problems(n)).some(Boolean);
  }
  /** Show a field's error: only after Continue was pressed on its step. */
  e(n: number, k: string) {
    return this.tried() && this.step() === n && !!this.problems(n)[k];
  }
  fileCount() {
    return this.form.documents.length + (this.editing() ? (this.selected()?.documents?.length ?? 0) : 0);
  }
  newMb() {
    return this.form.documents.reduce((a, d) => a + (d.size ?? 0), 0) / 1048576;
  }
  oldDocs() {
    return this.editing() ? (this.selected()?.documents ?? []) : [];
  }
  ext(name: string) {
    return (name.split('.').pop() ?? '').toUpperCase().slice(0, 4);
  }
  mb(bytes: number | undefined) {
    return ((bytes ?? 0) / 1048576).toFixed(1) + ' MB';
  }
  fileRules() {
    const p = this.problems(4);
    return [
      { t: this.t('At least 1 file', 'ملف واحد على الأقل'), ok: !p['none'] },
      ...(this.form.status === 'contracted'
        ? [{ t: this.t('A Contract file (needed for Contracted)', 'ملف عقد (مطلوب للتعاقد)'), ok: !p['contract'] }]
        : []),
      {
        t: this.t(
          `${this.form.documents.length}/10 files · ${this.newMb().toFixed(1)} / 10 MB this save`,
          `${this.form.documents.length}/10 ملفات · ${this.newMb().toFixed(1)} / 10 ميجا`,
        ),
        ok: !p['limit'],
      },
    ];
  }
  pickedLead() {
    return this.leadOptions().find((x) => x.id === this.form.leadId) ?? null;
  }
  pickSource(id: string) {
    const l = this.leadOptions().find((x) => x.id === id);
    this.form.leadId = id;
    if (l) {
      this.form.clientName = l.name;
      this.form.clientPhone = l.phone;
      if (!this.isSales() && l.ownerId && this.options()?.agents.some((a) => a.id === l.ownerId))
        this.form.agentId = l.ownerId;
    }
    this.chooseLead();
    this.leadSearch = '';
  }
  clearSource() {
    this.form.leadId = '';
    void this.loadLeads(this.leadSearch);
  }
  setSelling(k: 'primary' | 'resale') {
    this.form.sellingType = k;
    if (k === 'resale' && this.form.status === 'eoi') this.form.status = 'reservation';
  }
  setStatus(k: DealStatus) {
    this.form.status = k;
    if (k === 'contracted' && this.needsDevPct() && !this.devPct) this.chooseDeveloperPct();
  }
  pickDeveloper(id: string) {
    if (this.form.developerId === id) return;
    this.form.developerId = id;
    this.adding.set(null);
    this.chooseDeveloper();
  }
  /** Fill the suggested % for the chosen developer without touching the project. */
  private chooseDeveloperPct() {
    const bps = this.developerSuggestion()?.suggestedCommissionBps;
    if (bps && (!this.devPct || this.devPct === this.devPctAuto))
      this.devPct = this.devPctAuto = bpsToPercent(bps);
  }
  unitTypes() {
    const q = this.utq.trim().toLowerCase();
    return (this.options()?.unitTypes ?? []).filter((u) => !q || u.toLowerCase().includes(q));
  }
  pickUnitType(u: string) {
    this.form.details['unitType'] = u;
    this.utOpen.set(false);
    this.utq = '';
  }
  @HostListener('document:keydown.escape')
  onEscapeForUnitTypes() {
    if (this.utOpen()) this.utOpen.set(false);
  }
  /** Money inputs show 8,500,000 and keep plain digits. */
  get priceText() {
    const v = this.form.unitValueMinor ? Math.round(Number(this.form.unitValueMinor) / 100) : 0;
    return v ? v.toLocaleString('en-US') : '';
  }
  set priceText(v: string) {
    const n = Number(this.digits(v));
    this.form.unitValueMinor = n > 0 ? String(n * 100) : '';
  }
  get resPriceText() {
    const n = Number(this.digits(this.form.details['reservationPrice']));
    return n ? n.toLocaleString('en-US') : '';
  }
  set resPriceText(v: string) {
    this.form.details['reservationPrice'] = this.digits(v);
  }
  egpShort(egp: number) {
    const ar = this.ar();
    if (egp >= 1e6) {
      const v = +(egp / 1e6).toFixed(2);
      return ar ? `${v} مليون ج.م` : `EGP ${v}M`;
    }
    if (egp >= 1e3) {
      const v = Math.round(egp / 1e3);
      return ar ? `${v} ألف ج.م` : `EGP ${v}K`;
    }
    return ar ? `${egp} ج.م` : `EGP ${egp}`;
  }
  egpFull(egp: number) {
    const v = Math.round(egp).toLocaleString('en-US');
    return this.ar() ? `${v} ج.م` : `EGP ${v}`;
  }
  priceEgp() {
    return Number(this.form.unitValueMinor || 0) / 100;
  }
  claimEgp() {
    const b = this.devBps();
    return b ? (this.priceEgp() * b) / 10000 : 0;
  }
  claimLine() {
    const p = this.priceEgp(),
      c = this.claimEgp();
    return p && c
      ? this.t(
          `Developer claim ≈ ${this.egpShort(c)} on ${this.egpShort(p)}`,
          `مطالبة المطور ≈ ${this.egpShort(c)} على ${this.egpShort(p)}`,
        )
      : this.t('Enter price and % to see the claim', 'أدخل السعر والنسبة لرؤية المطالبة');
  }
  dateText(v: unknown) {
    const s = String(v ?? '');
    if (!/^\d{4}-\d{2}-\d{2}/.test(s)) return '—';
    return new Intl.DateTimeFormat(this.ar() ? 'ar-EG-u-nu-latn' : 'en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(new Date(s.slice(0, 10) + 'T00:00:00'));
  }
  kindName(k: string) {
    return k === 'id_copy' ? this.t('ID copy', 'صورة البطاقة') : this.label(k);
  }
  startAdd(k: 'dev' | 'proj') {
    this.adding.set(k);
    this.newName = this.newLoc = '';
    this.error.set('');
  }
  /** Owner only (the API allows the company admin): add a developer or project without leaving. */
  async saveNew() {
    const k = this.adding();
    const name = this.newName.trim();
    if (!k || name.length < 2 || this.saving()) return;
    if (k === 'proj' && this.newLoc.trim().length < 2) return;
    this.saving.set(true);
    this.error.set('');
    try {
      if (k === 'dev') {
        const r = await this.api.createDeveloper(name);
        this.options.set(await this.api.options());
        this.form.developerId = (r as { id: string }).id;
        this.form.projectId = '';
      } else {
        const code =
          name
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, '-')
            .replace(/^-|-$/g, '')
            .slice(0, 24) || 'P-' + Date.now().toString(36).toUpperCase();
        const r = await this.api.createProject({
          developerId: this.form.developerId,
          name,
          code: code.length < 2 ? code + '-1' : code,
          location: this.newLoc.trim(),
          segment: 'res',
        });
        this.options.set(await this.api.options());
        this.form.projectId = r.id;
      }
      this.adding.set(null);
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.saving.set(false);
    }
  }
  /** Which error screen a failed save gets; null shows the plain message. */
  private serverErrorKind(e: unknown, m: string): 'storage' | 'archived' | 'mismatch' | 'offline' | null {
    if (e instanceof TypeError || (typeof navigator !== 'undefined' && !navigator.onLine)) return 'offline';
    if (/storage limit/i.test(m)) return 'storage';
    if (/active lead/i.test(m)) return 'archived';
    if (/does not match its type/i.test(m)) return 'mismatch';
    return null;
  }
  serrText() {
    const k = this.serr();
    const T = {
      storage: [
        this.t('Company storage is full', 'مساحة تخزين الشركة ممتلئة'),
        this.t('Nothing was saved. Free up space or upgrade the plan, then try again.', 'لم يُحفظ شيء. أخلِ مساحة أو رقِّ الخطة ثم حاول مجددًا.'),
        this.t('Try again', 'حاول مجددًا'),
      ],
      archived: [
        this.t('This lead was archived', 'تمت أرشفة هذا العميل'),
        this.t('Someone archived the lead while you were filling the form. Nothing was saved.', 'أرشف أحدهم العميل أثناء ملء النموذج. لم يُحفظ شيء.'),
        this.t('Change lead', 'تغيير العميل'),
      ],
      mismatch: [
        this.t('A file doesn’t match its type', 'ملف لا يطابق نوعه'),
        this.t('One of the files isn’t really the type its name says. Nothing was saved. Remove it and upload the original.', 'أحد الملفات ليس من النوع المكتوب في اسمه. لم يُحفظ شيء. أزله وارفع الأصل.'),
        this.t('Go to documents', 'الذهاب للمستندات'),
      ],
      offline: [
        this.t('You’re offline', 'لا يوجد اتصال'),
        this.t('Nothing was saved. Your answers are still here; try again when you’re back online.', 'لم يُحفظ شيء. بياناتك ما زالت هنا؛ حاول عند عودة الاتصال.'),
        this.t('Try again', 'حاول مجددًا'),
      ],
    } as const;
    return k ? T[k] : null;
  }
  serrGo() {
    const k = this.serr();
    if (k === 'archived') {
      this.serr.set(null);
      this.clearSource();
      this.step.set(1);
    } else if (k === 'mismatch') {
      this.serr.set(null);
      this.step.set(4);
    } else {
      void this.save();
    }
  }
  nextLabel() {
    if (this.savingPhase() === 'upload') return this.t('Uploading…', 'جارٍ الرفع…');
    if (this.saving()) return this.t('Saving…', 'جارٍ الحفظ…');
    if (this.step() < 5) return this.t('Continue', 'متابعة');
    if (this.editing()) return this.approver() ? this.t('Save changes', 'حفظ التعديلات') : this.t('Resubmit for approval', 'إعادة الإرسال للاعتماد');
    return this.pending() ? this.t('Submit for approval', 'إرسال للاعتماد') : this.t('Create deal', 'إنشاء الصفقة');
  }
  /** Before saving: does this need an admin's review? */
  willWait() {
    return this.pending() || (!!this.editing() && !this.approver() && this.form.status === 'contracted');
  }
  reviewSections() {
    const f = this.form,
      d = f.details;
    const L = (rows: ([string, string] | null)[]) => rows.filter((x): x is [string, string] => !!x);
    const lead = this.pickedLead();
    return [
      {
        n: 1,
        t: this.t('Client and deal', 'العميل والصفقة'),
        rows: L([
          [this.t('Lead', 'العميل'), (lead?.name ?? this.leadName(f.leadId)) + (this.pickedColdCall() ? this.t(' (cold call)', ' (مكالمة باردة)') : '')],
          [this.t('Client', 'الاسم'), f.clientName],
          [this.t('Mobile', 'الموبايل'), '\u2066' + f.clientPhone + '\u2069'],
          [this.t('Agent', 'الاستشاري'), this.agentName(f.agentId)],
          [this.t('Type and status', 'النوع والحالة'), this.label(f.sellingType) + ' · ' + this.label(f.status)],
        ]),
      },
      {
        n: 2,
        t: this.t('Project and unit', 'المشروع والوحدة'),
        rows: L([
          [this.t('Developer', 'المطور'), this.developerSuggestion()?.name ?? '—'],
          [this.t('Project', 'المشروع'), this.projectName(f.projectId)],
          [this.t('Unit', 'الوحدة'), (d['unitNumber'] || '—') + ' · ' + (d['unitType'] || '—')],
          [this.t('Developer salesperson', 'مندوب المطور'), (d['developerSalesperson'] || '—') + ' · \u2066' + (d['developerSalespersonMobile'] || '') + '\u2069'],
        ]),
      },
      {
        n: 3,
        t: this.t('Unit, money and reservation', 'الوحدة والمبلغ والحجز'),
        rows: L([
          [this.t('Price', 'السعر'), this.priceEgp() ? this.egpFull(this.priceEgp()) : '—'],
          [this.t('Area', 'المساحة'), (d['area'] || '—') + ' m²'],
          [this.t('Finishing', 'التشطيب'), d['finishing'] || '—'],
          [this.t('Delivery', 'التسليم'), this.readyToMove(d['deliveryYears']) ? this.t('Ready to move', 'جاهز للسكن') : this.t(`${d['deliveryYears']} years`, `${d['deliveryYears']} سنوات`)],
          [this.t('Plan', 'الخطة'), this.t(`${d['downPaymentPercent']}% down · ${d['paymentPlanYears']} years`, `مقدم ${d['downPaymentPercent']}% · ${d['paymentPlanYears']} سنوات`)],
          this.needsDevPct() ? [this.t('Developer commission', 'عمولة المطور'), `${this.devPct}% · ≈ ${this.egpShort(this.claimEgp())}`] : null,
          [this.t('Reservation', 'الحجز'), this.egpFull(Number(this.digits(d['reservationPrice'])) || 0) + ' · ' + this.dateText(d['reservationDate'])],
          [this.t('Expected contract', 'العقد المتوقع'), this.dateText(d['expectedContractDate'])],
          d['tenPercentDate'] ? [this.t('10% date', 'تاريخ الـ10%'), this.dateText(d['tenPercentDate'])] : null,
          f.sellingType === 'resale' ? [this.t('Seller', 'البائع'), d['sellerOwner'] || '—'] : null,
          d['comment'] ? [this.t('Comment', 'تعليق'), d['comment']] : null,
        ]),
      },
      {
        n: 4,
        t: this.t('Documents', 'المستندات'),
        rows: [
          ...this.oldDocs().map((x) => [this.kindName(x.kind), x.fileName + this.t(' · already uploaded', ' · مرفوع مسبقًا')] as [string, string]),
          ...f.documents.map((x) => [this.kindName(x.kind), x.fileName] as [string, string]),
        ],
      },
    ];
  }
  summaryRows() {
    const d = this.form.details;
    return [
      [this.t('Agent', 'الاستشاري'), this.form.agentId ? this.agentName(this.form.agentId) : '—'],
      [this.t('Developer', 'المطور'), this.developerSuggestion()?.name ?? '—'],
      [this.t('Plan', 'الخطة'), d['paymentPlanYears'] ? this.t(`${d['downPaymentPercent'] || 0}% down · ${d['paymentPlanYears']} yrs`, `مقدم ${d['downPaymentPercent'] || 0}% · ${d['paymentPlanYears']} سنوات`) : '—'],
      [this.t('Reservation', 'الحجز'), d['reservationPrice'] ? this.egpShort(Number(this.digits(d['reservationPrice']))) : '—'],
      [this.t('Files', 'الملفات'), String(this.fileCount())],
    ];
  }
  /** The result screen's "What happened" list. */
  happened(r: Deal) {
    const rows: { c: string; t: string; s: string }[] = [];
    if (this.doneColdCall)
      rows.push({
        c: '#0F766E',
        t: this.doneExisting
          ? this.t(`Added to ${this.doneExisting}’s lead`, `أُضيفت لعميل ${this.doneExisting}`)
          : this.t('Cold call became a lead', 'تحولت المكالمة إلى عميل'),
        s: this.doneExisting
          ? this.t('A lead with the same phone already existed', 'كان هناك عميل بنفس الرقم')
          : this.t('Same owner and status · tasks moved', 'نفس المسؤول والحالة · نُقلت المهام'),
      });
    const ls = { eoi: this.t('EOI', 'إبداء اهتمام'), reservation: this.t('Reserved', 'محجوز'), contracted: this.t('Closed deal · stage Won', 'صفقة مغلقة · فوز'), cancelled: this.t('Cancelled', 'ملغاة') } as Record<string, string>;
    if (r.approvalStatus === 'approved')
      rows.push({
        c: '#3F6212',
        t: this.t('Lead status → ', 'حالة العميل ← ') + (ls[r.status] ?? r.status),
        s: this.t('The lead follows its most advanced deal', 'يتبع العميل أكثر صفقاته تقدمًا'),
      });
    rows.push({
      c: '#B42357',
      t:
        r.approvalStatus === 'pending'
          ? this.t('Owner and Sales Admins notified', 'تم إبلاغ المالك ومسؤولي المبيعات')
          : this.t('Logged in History and the audit log', 'سُجلت في السجل وسجل التغييرات'),
      s: this.t(`${this.doneFiles} file${this.doneFiles === 1 ? '' : 's'} stored`, `تم حفظ ${this.doneFiles} ملف`),
    });
    if (r.approvalStatus === 'approved' && r.status === 'contracted') {
      const claim = r.developerCommissionBps ? (Number(r.unitValueMinor) / 100) * (r.developerCommissionBps / 10000) : 0;
      const note = r.financeNote ?? '';
      const notBooked = this.t(
        'The deal is approved. Finance can book the claim later from the deal.',
        'الصفقة معتمدة. يمكن للمالية تسجيل المطالبة لاحقًا من الصفقة.',
      );
      if (r.developerClaimObligationId)
        rows.push({
          c: '#9A6412',
          t: this.t('Developer claim booked in Finance', 'تم تسجيل مطالبة المطور في المالية'),
          s: claim
            ? this.t(`≈ ${this.egpShort(claim)} + VAT, due per Finance settings`, `≈ ${this.egpShort(claim)} + ض.ق.م، الاستحقاق حسب إعدادات المالية`)
            : this.t('+ VAT, due per Finance settings', '+ ض.ق.م، الاستحقاق حسب إعدادات المالية'),
        });
      else if (note === 'finance_not_setup')
        rows.push({ c: '#C2412D', t: this.t('Claim not booked · Finance isn’t set up', 'لم تُسجل المطالبة · المالية غير مُعدّة'), s: notBooked });
      else if (note === 'no_developer_agreement')
        rows.push({ c: '#C2412D', t: this.t('Claim not booked · no developer agreement', 'لم تُسجل المطالبة · لا توجد اتفاقية مع المطور'), s: notBooked });
      else if (note === 'zero_commission')
        rows.push({ c: '#C2412D', t: this.t('Claim not booked · commission is 0', 'لم تُسجل المطالبة · العمولة صفر'), s: this.t('Nothing to claim. Edit the commission if that’s wrong.', 'لا شيء للمطالبة. عدّل العمولة إن كان خطأ.') });
      else if (note.startsWith('posting_failed'))
        rows.push({ c: '#C2412D', t: this.t('Claim not booked · posting failed', 'لم تُسجل المطالبة · فشل الترحيل'), s: notBooked });
    }
    return rows;
  }
  doneTitle(r: Deal) {
    if (r.approvalStatus === 'pending')
      return this.editing() ? this.t('Resubmitted for approval', 'أُعيد إرسالها للاعتماد') : this.t('Sent for approval', 'أُرسلت للاعتماد');
    return this.editing() ? this.t('Deal saved', 'تم حفظ الصفقة') : this.t('Deal saved and approved', 'تم حفظ الصفقة واعتمادها');
  }
  viewDone() {
    const r = this.done();
    if (!r) return;
    this.step.set(0);
    this.done.set(null);
    if (r.id !== this.dealId) void this.show(r.id);
    else void this.open(r.id);
  }
  private message(e: unknown) {
    const x = e as any;
    return x?.error?.message ?? x?.message ?? String(e);
  }
}
