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

type Upload = { kind: string; fileName: string; mimeType: string; data: string };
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
  styleUrls: ['../company-ui.scss', './deals.scss'],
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
  step = signal(0);
  readonly stepDefs = [
    { n: 1, en: 'Client & deal', ar: 'المشتري والصفقة' },
    { n: 2, en: 'Project & unit', ar: 'المشروع والوحدة' },
    { n: 3, en: 'Financials & reservation', ar: 'البيانات المالية والحجز' },
    { n: 4, en: 'Documents', ar: 'المستندات' },
    { n: 5, en: 'Review', ar: 'مراجعة' },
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
    ['comment', 'Comment', 'ملاحظة', 'Optional notes', 'ملاحظات اختيارية'],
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
      const q: Record<string, string> = { page: String(this.page()), limit: '30' };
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
    this.step.set(1);
    this.error.set('');
  }
  closeWizard() {
    this.step.set(0);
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
    this.editing.set(d.id);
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
    if (this.step() === 1) {
      if (
        !this.form.leadId ||
        !this.form.clientName.trim() ||
        !/^\+[1-9][0-9]{7,14}$/.test(this.form.clientPhone) ||
        !this.form.agentId
      ) {
        this.error.set(
          this.t(
            'Choose a lead and agent, then enter the buyer name and international phone number.',
            'اختر العميل المحتمل والمندوب، ثم أدخل اسم المشتري ورقم هاتفه بصيغة دولية.',
          ),
        );
        return;
      }
      if (this.form.sellingType === 'resale' && this.form.status === 'eoi')
        this.form.status = 'reservation';
    }
    if (this.step() === 2) {
      const d = this.form.details;
      if (
        !this.form.developerId ||
        !this.form.projectId ||
        !String(d['developerSalesperson'] ?? '').trim() ||
        !String(d['developerSalespersonMobile'] ?? '').trim()
      ) {
        this.error.set(
          this.t(
            'Choose a developer and project, then enter the developer salesperson details.',
            'اختر المطوّر والمشروع، ثم أدخل بيانات مندوب المطوّر.',
          ),
        );
        return;
      }
    }
    if (this.step() === 3) {
      const d = this.form.details;
      if (!this.form.unitValueMinor) {
        this.error.set(this.t('Enter the unit total sale price.', 'أدخل سعر بيع الوحدة الإجمالي.'));
        return;
      }
      const required = [
        'area',
        'finishing',
        'deliveryYears',
        'paymentPlanYears',
        'downPaymentPercent',
        'expectedContractDate',
        'reservationPrice',
        'reservationDate',
      ];
      if (
        required.some((k) => !String(d[k] ?? '').trim()) ||
        (this.form.sellingType === 'resale' && !d['sellerOwner']?.trim())
      ) {
        this.error.set(
          this.t(
            'Complete all required unit financial and reservation fields.',
            'أكمل بيانات الوحدة المالية وبيانات الحجز المطلوبة.',
          ),
        );
        return;
      }
    }
    if (
      this.step() === 4 &&
      this.form.documents.length === 0 &&
      !(this.editing() && this.selected()?.documents?.length)
    ) {
      this.error.set(this.t('Add at least one document.', 'ارفع مستندًا واحدًا على الأقل.'));
      return;
    }
    if (this.step() === 4 && this.contractMissing()) {
      this.error.set(
        this.t('Upload the contract document to continue.', 'ارفع مستند العقد للمتابعة.'),
      );
      return;
    }
    this.step.update((x) => Math.min(x + 1, 5));
  }
  back() {
    this.error.set('');
    this.step.update((x) => Math.max(1, x - 1));
  }
  /** The stepper nav only ever jumps backward; each forward step is gated by next()'s validation. */
  goToStep(n: number) {
    if (n < this.step()) {
      this.error.set('');
      this.step.set(n);
    }
  }
  async addFiles(event: Event, kind: string) {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    for (const f of files) {
      if (f.size > 5242880) {
        this.error.set(
          this.t('Each file must be 5 MB or less.', 'حجم كل ملف يجب ألا يتجاوز 5 ميجابايت.'),
        );
        continue;
      }
      if (
        ![
          'application/pdf',
          'application/msword',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'image/png',
          'image/jpeg',
        ].includes(f.type)
      ) {
        this.error.set(
          this.t('Use PDF, Word, PNG or JPG files.', 'ارفع PDF أو Word أو PNG أو JPG.'),
        );
        continue;
      }
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(f);
      });
      this.form.documents.push({ kind, fileName: f.name, mimeType: f.type, data });
    }
    input.value = '';
  }
  removeFile(index: number) {
    this.form.documents.splice(index, 1);
  }
  async save() {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      const id = this.editing();
      const body: Record<string, unknown> = {
        ...this.form,
        details: this.form.details,
        documents: this.form.documents,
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
      const r = await this.api.save(body, id ?? undefined);
      this.closeWizard();
      if (r.id !== this.dealId) await this.show(r.id);
      else await this.open(r.id);
    } catch (e) {
      this.error.set(this.message(e));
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
  private message(e: unknown) {
    const x = e as any;
    return x?.error?.message ?? x?.message ?? String(e);
  }
}
