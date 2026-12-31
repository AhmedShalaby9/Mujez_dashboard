import { Pager } from '../../../shared/pager';
import { RUNTIME_CONFIG } from '../../../runtime-config';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PhoneInput } from '../../../phone-input';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../auth.service';
import { CompanyUiState } from '../company-ui-state';
import { CompactAmountDirective } from '../../../compact-amount.directive';
import { minorAmount, majorAmount, salesMoney } from '../../../sales-api.service';
import {
  type OfficeField,
  clientFields,
  propertyFields,
  commonFilters,
  purposes,
  propertyTypes,
  listingTypes,
  furnishing,
  clientStatuses,
  propertyStatuses,
  dealStatuses,
} from './office-fields';
const WHATSAPP_ICON =
  'M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.39-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.91-2.21-.24-.58-.49-.5-.67-.51l-.57-.01c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.62.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35zm-5.42 7.4h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.88 9.89-9.88a9.82 9.82 0 0 1 6.99 2.9 9.82 9.82 0 0 1 2.89 6.99c0 5.45-4.44 9.88-9.88 9.88zm8.41-18.3A11.82 11.82 0 0 0 12.05 0C5.5 0 .16 5.34.16 11.89c0 2.1.55 4.14 1.59 5.95L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.68 1.45h.01c6.55 0 11.89-5.34 11.89-11.9 0-3.17-1.23-6.16-3.48-8.41z';
@Component({
  selector: 'app-office',
  imports: [Pager, FormsModule, PhoneInput, RouterLink, CompactAmountDirective],
  templateUrl: './office.html',
  styleUrls: [
    '../../admin-shell/admin-ui.scss',
    '../../admin-shell/admin-table.scss',
    '../company-ui.scss',
    './office.scss',
  ],
})
export class Office {
  readonly auth = inject(AuthService);
  private readonly config = inject(RUNTIME_CONFIG);
  readonly ui = inject(CompanyUiState);
  readonly route = inject(ActivatedRoute);
  readonly router = inject(Router);
  readonly view = this.route.snapshot.data['officeView'] as
    'dashboard' | 'clients' | 'properties' | 'bookings' | 'deals';
  /** Set on a property's own page, `office/properties/:id`. */
  readonly propertyId: string | null =
    this.view === 'properties' ? (this.route.snapshot.params?.['id'] ?? null) : null;
  readonly photo = signal(0);
  readonly rows = signal<any[]>([]);
  readonly total = signal(0);
  readonly page = signal(1);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly options = signal<any>({ staff: [], scope: 'own' });
  readonly detail = signal<any>(null);
  readonly matches = signal<any>(null);
  readonly matching = signal(false);
  readonly savedFilters = signal<any[]>([]);
  readonly summary = signal<any>({});
  readonly mode = signal<
    'client' | 'property' | 'activity' | 'book' | 'close' | 'cancel' | 'renew' | null
  >(null);
  readonly fields = signal<OfficeField[]>([]);
  readonly target = signal<any>(null);
  readonly choices = signal<any[]>([]);
  readonly bookStep = signal<'property' | 'client'>('client');
  readonly choiceTotal = signal(0);
  readonly choicePage = signal(1);
  readonly choiceLoading = signal(false);
  readonly ar = computed(() => this.ui.lang() === 'ar');
  readonly canManage = computed(
    () => this.auth.user()?.permissions.includes('leads.manage') ?? false,
  );
  readonly canBook = computed(
    () => this.canManage() && !!this.auth.user()?.permissions.includes('reservations.manage'),
  );
  form: any = {};
  filters: Record<string, any> = {};
  filterName = '';
  savedId = '';
  filtersOpen = false;
  lookup = '';
  matchPurpose = 'rent';
  private requestId = '';
  private signature = '';
  private generation = 0;
  private detailGeneration = 0;
  private choiceGeneration = 0;
  private choiceSearchTimer?: ReturnType<typeof setTimeout>;
  private readonly choicePageSize = 100;
  readonly purposes = purposes;
  readonly clientStatuses = clientStatuses;
  readonly propertyStatuses = propertyStatuses;
  readonly dealStatuses = dealStatuses;
  readonly listingTypes = listingTypes;
  visibleFields() {
    if (this.mode() !== 'property') return this.fields();
    const type = this.form.listingType;
    return this.fields().filter((field) => {
      if (field.key === 'salePrice') return type?.startsWith('sale_') || type === 'both';
      if (field.key === 'downPayment') return type === 'sale_installments';
      if (['rentPrice', 'deposit', 'minLeaseMonths'].includes(field.key))
        return type === 'rent' || type === 'rent_furnished' || type === 'both';
      if (field.key === 'furnishing') return type !== 'rent_furnished';
      if (field.key === 'deliveryYear') return !this.form.immediateDelivery;
      // Only a property with a garden asks for the garden's area.
      if (field.key === 'gardenArea') return !!this.form.garden;
      return true;
    });
  }
  /** Label and value pairs shown on the property page. */
  specs(d: any): [string, string | number][] {
    const x = d.data,
      dash = (v: any) => (v === null || v === undefined || v === '' ? '—' : v);
    return [
      [this.t('Type', 'النوع'), this.label(x.type)],
      [this.t('Furnishing', 'الفرش'), this.label(x.furnishing)],
      [this.t('Area · m²', 'المساحة · م²'), dash(x.area)],
      [
        this.t('Garden', 'الحديقة'),
        x.garden ? x.gardenArea + ' ' + this.t('m²', 'م²') : this.t('No garden', 'بدون حديقة'),
      ],
      [this.t('Bedrooms', 'غرف النوم'), dash(x.bedrooms)],
      [this.t('Bathrooms', 'الحمامات'), dash(x.bathrooms)],
      [this.t('Floor', 'الدور'), dash(x.floor)],
      [this.t('Address', 'العنوان'), dash(x.address)],
      [this.t('Area', 'المنطقة'), dash(x.areaName)],
      [this.t('Project', 'المشروع'), dash(x.city)],
      [this.t('Group / compound', 'المجموعة / الكمبوند'), dash(x.groupName)],
      [this.t('Building', 'العمارة'), dash(x.buildingNumber)],
      [this.t('Unit', 'الوحدة'), dash(x.unitNumber)],
      [this.t('Finishing', 'التشطيب'), dash(x.finish)],
      [
        this.t('Delivery', 'التسليم'),
        x.immediateDelivery ? this.t('Immediate delivery', 'استلام فوري') : dash(x.deliveryYear),
      ],
      [this.t('Property additions', 'إضافات العقار'), dash(x.additions)],
      [this.t('Available from', 'متاح من'), dash(d.booking?.leaseEnd || x.availableOn)],
      [this.t('Last confirmation', 'آخر تأكيد'), dash(x.verifiedOn)],
      [this.t('Responsible salesperson', 'السيلز المسؤول'), dash(d.responsible.name)],
      [this.t('Added by', 'أضيف بواسطة'), dash(d.createdBy.name) + ' · ' + this.date(d.createdAt)],
    ];
  }
  listingLabel(data: any) {
    const type =
      data.listingType ||
      (data.purpose === 'sale'
        ? 'sale_cash'
        : data.purpose === 'rent'
          ? data.furnishing === 'furnished'
            ? 'rent_furnished'
            : 'rent'
          : 'both');
    const item = listingTypes.find((x) => x[0] === type);
    return item ? this.t(item[1], item[2]) : this.label(type);
  }
  cityOptions(includeArchived = false): [string, string, string][] {
    return (this.options().cities ?? [])
      .filter((c: any) => includeArchived || !c.archived || c.id === this.form.cityId)
      .map((c: any) => [
        c.id,
        c.nameEn + (c.archived ? ' (deleted)' : ''),
        c.nameAr + (c.archived ? ' (محذوفة)' : ''),
      ]);
  }
  /** Projects offered on a client. The server already limits the list to the
   * salesperson's own; archived ones stay only while selected. */
  projectChoices() {
    const selected: string[] = this.form.projectIds ?? [];
    return (this.options().cities ?? []).filter((c: any) => !c.archived || selected.includes(c.id));
  }
  toggleProject(id: string, checked: boolean) {
    const rest = (this.form.projectIds ?? []).filter((x: string) => x !== id);
    this.form.projectIds = checked ? [...rest, id] : rest;
  }
  projectNames(needs: any) {
    const names = (this.options().cities ?? [])
      .filter((c: any) => needs?.projectIds?.includes(c.id))
      .map((c: any) => this.t(c.nameEn, c.nameAr));
    return names.join('، ');
  }
  ownerPhoneLocal(value: string) {
    return String(value ?? '');
  }
  now() {
    return new Date().toISOString();
  }
  t(en: string, ar: string) {
    return this.ar() ? ar : en;
  }
  money(v: any) {
    return v == null ? this.t('Not set', 'غير محدد') : salesMoney(String(v));
  }
  budgetRange(needs: any, kind: 'sale' | 'rent') {
    const from = needs?.[kind + 'BudgetFromMinor'] ?? needs?.[kind + 'BudgetMinor'] ?? null;
    const to = needs?.[kind + 'BudgetToMinor'] ?? needs?.[kind + 'BudgetMinor'] ?? null;
    if (from == null && to == null) return this.t('Not set', 'غير محدد');
    if (from == null) return this.t('Up to ' + this.money(to), 'حتى ' + this.money(to));
    if (to == null || String(from) === String(to)) return this.money(from);
    return this.money(from) + ' – ' + this.money(to);
  }
  title() {
    return this.t(
      {
        dashboard: 'Office overview',
        clients: 'Clients',
        properties: 'Office properties',
        bookings: 'Bookings',
        deals: 'Deals',
      }[this.view],
      {
        dashboard: 'ملخص المكتب',
        clients: 'العملاء',
        properties: 'عقارات المكتب',
        bookings: 'الحجوزات',
        deals: 'الصفقات',
      }[this.view],
    );
  }
  label(v: string) {
    const found = [
      ...purposes,
      ...propertyTypes,
      ...furnishing,
      ...clientStatuses,
      ...propertyStatuses,
      ...dealStatuses,
    ].find((x) => x[0] === v);
    return found ? this.t(found[1], found[2]) : v;
  }
  date(v: any) {
    if (!v) return '—';
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
    return new Intl.DateTimeFormat(this.ar() ? 'ar-EG' : 'en-GB', {
      timeZone: 'Africa/Cairo',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(v));
  }
  local(v: any) {
    if (!v) return '';
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(v));
    const g = (k: string) => parts.find((p) => p.type === k)?.value;
    return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}`;
  }
  private querySub = this.route.queryParamMap.subscribe((p) => {
    if (this.view === 'clients' && p.get('new') && this.options().staff.length)
      this.begin('client');
  });
  ngOnDestroy() {
    this.querySub.unsubscribe();
    this.generation++;
    this.detailGeneration++;
    this.choiceGeneration++;
    if (this.choiceSearchTimer) clearTimeout(this.choiceSearchTimer);
  }
  /** Where each list starts: bookings on open bookings, properties on what's still available. */
  private defaultFilters(): Record<string, any> {
    return this.view === 'bookings'
      ? { status: 'booked' }
      : this.view === 'properties'
        ? { status: 'available' }
        : {};
  }
  constructor() {
    this.filters = this.defaultFilters();
    void this.start();
  }
  async api(path: string, body?: any) {
    return this.auth.request('/api/v1/office/' + path, body);
  }
  async start() {
    const linked = this.route.snapshot.queryParamMap.get('propertyId');
    if (this.view === 'properties' && !this.propertyId && linked) {
      this.showProperty(linked);
      return;
    }
    try {
      this.options.set(await this.api('options'));
      if (this.propertyId) {
        await this.openDetail(this.propertyId);
        return;
      }
      if (this.view === 'clients' && this.route.snapshot.queryParamMap.get('new'))
        this.begin('client');
      await this.load();
      if (['clients', 'properties'].includes(this.view))
        this.savedFilters.set((await this.api('filters?view=' + this.view)).items);
      const id = this.route.snapshot.queryParamMap.get('clientId');
      if (id && this.view === 'clients') await this.openDetail(id);
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }
  async load() {
    // The property page has no list: refreshing it reloads the property.
    if (this.propertyId) return this.openDetail(this.propertyId);
    const n = ++this.generation;
    this.loading.set(true);
    this.error.set('');
    try {
      if (this.view === 'dashboard') {
        const results = await Promise.all([
          this.api('clients?limit=1'),
          this.api('properties?limit=1&status=available'),
          this.api('deals?limit=1&status=booked'),
          this.api('deals?limit=1&status=rented'),
          this.api('deals?limit=1&status=sold'),
        ]);
        if (n === this.generation)
          this.summary.set({
            clients: results[0].total,
            properties: results[1].total,
            bookings: results[2].total,
            closed: results[3].total + results[4].total,
          });
        return;
      }
      const q: Record<string, string> = { page: String(this.page()), limit: '24' };
      for (const [key, value] of Object.entries(this.filters)) {
        if (value === null || value === undefined || value === '') continue;
        q[key] = ['minPrice', 'maxPrice'].includes(key)
          ? minorAmount(String(value))!
          : String(value);
      }
      const r = await this.api(
        (this.view === 'bookings' ? 'deals' : this.view) + '?' + new URLSearchParams(q),
      );
      if (n !== this.generation) return;
      this.rows.set(r.items);
      this.total.set(r.total);
    } catch (e) {
      if (n === this.generation) {
        this.rows.set([]);
        this.total.set(0);
        this.error.set((e as Error).message);
      }
    } finally {
      if (n === this.generation) this.loading.set(false);
    }
  }
  apply() {
    this.filtersOpen = false;
    this.page.set(1);
    void this.load();
  }
  reset() {
    this.filters = this.defaultFilters();
    this.savedId = '';
    this.apply();
  }
  removeFilter(key: string) {
    delete this.filters[key];
    this.apply();
  }
  activeFilters() {
    return Object.entries(this.filters).filter(
      ([, v]) => v !== '' && v !== null && v !== undefined,
    );
  }
  filterLabel(key: string) {
    const f = this.filterFields().find((x) => x.key === key);
    return f ? this.t(f.en, f.ar) : key;
  }
  filterFields(): OfficeField[] {
    const staff = this.options().staff.map(
      (x: any) => [x.id, x.name, x.name] as [string, string, string],
    );
    const status =
      this.view === 'clients'
        ? clientStatuses
        : this.view === 'properties'
          ? propertyStatuses
          : dealStatuses;
    const extra: OfficeField[] = [
      { key: 'status', en: 'Status', ar: 'الحالة', options: status },
      {
        key: 'ownerId',
        en: this.view === 'properties' ? 'Responsible salesperson' : 'Salesperson',
        ar: 'السيلز المسؤول',
        options: staff,
      },
      {
        key: 'sort',
        en: 'Sort',
        ar: 'الترتيب',
        options: [
          ['newest', 'Newest', 'الأحدث'],
          ['oldest', 'Oldest', 'الأقدم'],
          ...(this.view === 'properties'
            ? ([
                ['price_low', 'Price low to high', 'السعر تصاعديًا'],
                ['price_high', 'Price high to low', 'السعر تنازليًا'],
                ['area_high', 'Largest area', 'المساحة الأكبر'],
              ] as [string, string, string][])
            : []),
        ],
      },
    ];
    if (this.view === 'clients')
      return [
        ...commonFilters,
        ...extra,
        { key: 'source', en: 'Source', ar: 'المصدر' },
        { key: 'lastContactBefore', en: 'Last contact before', ar: 'آخر تواصل قبل', type: 'date' },
        { key: 'moveInBefore', en: 'Move-in by', ar: 'السكن قبل', type: 'date' },
        {
          key: 'callbacks',
          en: 'Follow-up',
          ar: 'المتابعة',
          options: [
            ['due', 'Due / overdue', 'مستحقة / متأخرة'],
            ['scheduled', 'Scheduled', 'لها موعد'],
            ['none', 'No follow-up date', 'بدون موعد'],
            ['no_contact', 'Never called', 'لم يتم الاتصال'],
          ],
        },
      ];
    if (this.view === 'properties')
      return [
        ...commonFilters.filter((f) => f.key !== 'purpose'),
        { key: 'listingType', en: 'Listing type', ar: 'نوع العرض', options: listingTypes },
        ...extra,
        { key: 'createdBy', en: 'Added by', ar: 'أضيف بواسطة', options: staff },
        { key: 'city', en: 'Project', ar: 'مشروع', options: this.cityOptions(true) },
        { key: 'finish', en: 'Finishing', ar: 'التشطيب' },
        { key: 'groupName', en: 'Group / compound', ar: 'المجموعة / الكمبوند' },
        { key: 'buildingNumber', en: 'Building number', ar: 'رقم العمارة' },
        {
          key: 'unitNumber',
          en: 'Unit number (exact)',
          ar: 'رقم الوحدة (مطابقة تامة)',
        },
        { key: 'deliveryYear', en: 'Delivery year', ar: 'سنة الاستلام', type: 'number' },
        {
          key: 'immediateDelivery',
          en: 'Delivery',
          ar: 'التسليم',
          options: [
            ['true', 'Immediate delivery only', 'استلام فوري فقط'],
            ['false', 'Has a delivery year', 'له سنة استلام'],
          ],
        },
        { key: 'minFloor', en: 'Minimum floor', ar: 'أقل دور', type: 'number' },
        { key: 'maxFloor', en: 'Maximum floor', ar: 'أعلى دور', type: 'number' },
        { key: 'verifiedBefore', en: 'Last confirmed before', ar: 'آخر تأكيد قبل', type: 'date' },
        { key: 'availableBefore', en: 'Available by', ar: 'متاح بحلول', type: 'date' },
        {
          key: 'expiring',
          en: 'Lease ending soon',
          ar: 'إيجار ينتهي قريبًا',
          options: [['15', 'Within 15 days', 'خلال ١٥ يومًا']],
        },
      ];
    return [
      commonFilters[0],
      {
        key: 'purpose',
        en: 'Purpose',
        ar: 'الغرض',
        options: purposes.filter((p) => p[0] !== 'both'),
      },
      ...extra,
      commonFilters[11],
      commonFilters[12],
    ];
  }
  async saveFilters() {
    if (!this.filterName.trim()) return;
    try {
      const filters: any = { ...this.filters };
      for (const k of ['minPrice', 'maxPrice'])
        if (filters[k]) filters[k] = minorAmount(String(filters[k]));
      for (const k of Object.keys(filters))
        if (filters[k] === '' || filters[k] == null) delete filters[k];
      await this.api('filters', {
        requestId: crypto.randomUUID(),
        data: { view: this.view, name: this.filterName.trim(), filters },
      });
      this.savedFilters.set((await this.api('filters?view=' + this.view)).items);
      this.filterName = '';
      this.notice.set(this.t('Filters saved.', 'تم حفظ الفلاتر.'));
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }
  useSaved() {
    const f = this.savedFilters().find((x) => x.id === this.savedId);
    if (!f) return;
    this.filters = { ...f.filters };
    for (const k of ['minPrice', 'maxPrice'])
      if (this.filters[k]) this.filters[k] = majorAmount(String(this.filters[k]));
    this.apply();
  }
  paginate(d: number) {
    if (this.page() + d < 1 || this.loading()) return;
    this.page.update((p) => p + d);
    void this.load();
  }
  async openDetail(id: string) {
    const n = ++this.detailGeneration;
    this.error.set('');
    this.matches.set(null);
    try {
      const r = await this.api(this.view + '/' + id);
      if (n === this.detailGeneration) {
        this.detail.set(r);
        this.matchPurpose = r.needs?.purpose === 'sale' ? 'sale' : 'rent';
      }
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }
  closeDetail() {
    if (this.saving()) return;
    this.detailGeneration++;
    this.detail.set(null);
    this.matches.set(null);
  }
  closeForm() {
    if (this.saving()) return;
    this.choiceGeneration++;
    if (this.choiceSearchTimer) clearTimeout(this.choiceSearchTimer);
    this.mode.set(null);
    this.choices.set([]);
  }
  begin(mode: NonNullable<ReturnType<typeof this.mode>>, row: any = null) {
    if (this.saving()) return;
    this.target.set(row);
    this.mode.set(mode);
    this.error.set('');
    this.requestId = crypto.randomUUID();
    this.signature = '';
    this.choiceGeneration++;
    if (this.choiceSearchTimer) clearTimeout(this.choiceSearchTimer);
    this.choicePage.set(1);
    this.choiceTotal.set(0);
    this.lookup = '';
    this.choices.set([]);
    this.form = {};
    if (mode === 'client') {
      this.form = {
        name: '',
        phone: '',
        email: '',
        source: 'inbound_call',
        status: 'new',
        purpose: 'rent',
        areas: '',
        projectIds: [],
        type: '',
        furnishing: '',
        saleBudgetFrom: '',
        saleBudgetTo: '',
        rentBudgetFrom: '',
        rentBudgetTo: '',
        minBedrooms: null,
        minBathrooms: null,
        minArea: null,
        maxArea: null,
        moveIn: '',
        followUpAt: '',
        ...(row
          ? {
              ...row,
              ...row.needs,
              areas: (row.needs.areas ?? []).join('\n'),
              saleBudgetFrom: row.needs.saleBudgetFromMinor || row.needs.saleBudgetMinor
                ? majorAmount(row.needs.saleBudgetFromMinor ?? row.needs.saleBudgetMinor)
                : '',
              saleBudgetTo: row.needs.saleBudgetToMinor || row.needs.saleBudgetMinor
                ? majorAmount(row.needs.saleBudgetToMinor ?? row.needs.saleBudgetMinor)
                : '',
              rentBudgetFrom: row.needs.rentBudgetFromMinor || row.needs.rentBudgetMinor
                ? majorAmount(row.needs.rentBudgetFromMinor ?? row.needs.rentBudgetMinor)
                : '',
              rentBudgetTo: row.needs.rentBudgetToMinor || row.needs.rentBudgetMinor
                ? majorAmount(row.needs.rentBudgetToMinor ?? row.needs.rentBudgetMinor)
                : '',
              followUpAt: this.local(row.followUpAt),
              ownerId: row.owner.id,
              projectIds: [...(row.needs.projectIds ?? [])],
            }
          : {}),
      };
      const limited = !!this.options().restrictedProjects;
      // A salesperson with a single project does not need to pick it.
      if (!row && limited && this.projectChoices().length === 1)
        this.form.projectIds = [this.projectChoices()[0].id];
      this.fields.set([
        ...clientFields.map((f) => (f.key === 'projectIds' ? { ...f, required: limited } : f)),
        ...(this.options().scope !== 'own'
          ? [
              {
                key: 'ownerId',
                en: 'Responsible salesperson',
                ar: 'السيلز المسؤول',
                options: this.staffOptions(),
              },
            ]
          : []),
      ]);
    }
    if (mode === 'property') {
      this.form = {
        title: '',
        ownerName: '',
        ownerPhone: '',
        cityId: '',
        areaName: '',
        address: '',
        groupName: '',
        buildingNumber: '',
        unitNumber: '',
        type: 'apartment',
        purpose: 'rent',
        listingType: 'rent',
        furnishing: 'unfurnished',
        bedrooms: null,
        bathrooms: null,
        area: null,
        garden: false,
        gardenArea: null,
        floor: null,
        finish: '',
        additions: '',
        immediateDelivery: false,
        deliveryYear: null,
        salePrice: '',
        downPayment: '',
        rentPrice: '',
        deposit: '',
        minLeaseMonths: 1,
        availableOn: '',
        verifiedOn: '',
        photos: '',
        description: '',
        negotiable: false,
        ...(row
          ? {
              ...row.data,
              title: row.title,
              ownerPhone: this.ownerPhoneLocal(row.data.ownerPhones[0]),
              cityId:
                row.data.cityId ??
                (this.options().cities ?? []).find((c: any) =>
                  [c.nameEn, c.nameAr].includes(row.data.city),
                )?.id ??
                '',
              photos: (row.data.photos ?? []).join('\n'),
              salePrice: row.data.saleMinor ? majorAmount(row.data.saleMinor) : '',
              downPayment: row.data.downPaymentMinor ? majorAmount(row.data.downPaymentMinor) : '',
              rentPrice: row.data.rentMinor ? majorAmount(row.data.rentMinor) : '',
              listingType:
                row.data.listingType ??
                (row.data.purpose === 'both'
                  ? 'both'
                  : row.data.purpose === 'sale'
                    ? 'sale_cash'
                    : row.data.furnishing === 'furnished'
                      ? 'rent_furnished'
                      : 'rent'),
              deposit: row.data.depositMinor ? majorAmount(row.data.depositMinor) : '',
              responsibleId: row.responsible.id,
              status: row.status,
            }
          : {}),
      };
      this.fields.set([
        ...propertyFields.map((f) =>
          f.key === 'cityId'
            ? { ...f, options: this.cityOptions() }
            : f.key === 'listingType' && row?.data.purpose === 'both'
              ? {
                  ...f,
                  options: [
                    ...listingTypes,
                    ['both', 'Sale and rent (existing)', 'بيع وإيجار (عرض حالي)'] as [
                      string,
                      string,
                      string,
                    ],
                  ],
                }
              : f,
        ),
        // Booked and rented follow their deal; available, withdrawn and sold
        // (e.g. sold outside the system) can be set by hand.
        ...(row && ['available', 'withdrawn', 'sold'].includes(row.status)
          ? [
              {
                key: 'status',
                en: 'Availability',
                ar: 'التوافر',
                options: propertyStatuses.filter((x) =>
                  ['available', 'withdrawn', 'sold'].includes(x[0]),
                ),
              },
            ]
          : []),
        ...(this.options().scope !== 'own'
          ? [
              {
                key: 'responsibleId',
                en: 'Responsible salesperson',
                ar: 'السيلز المسؤول',
                options: this.staffOptions(),
              },
            ]
          : []),
      ]);
    }
    if (mode === 'activity') {
      this.form = {
        kind: 'call',
        notes: '',
        propertyId: '',
        scheduledAt: '',
        followUpAt: this.local(row.followUpAt),
        outcome: '',
      };
      this.fields.set([
        {
          key: 'kind',
          en: 'Activity',
          ar: 'النشاط',
          options: [
            ['call', 'Call', 'مكالمة'],
            ['note', 'Note', 'ملاحظة'],
            ['viewing', 'Viewing', 'معاينة'],
          ],
        },
        { key: 'notes', en: 'Notes', ar: 'الملاحظات', type: 'textarea', required: true },
        { key: 'outcome', en: 'Outcome', ar: 'النتيجة' },
        {
          key: 'scheduledAt',
          en: 'Viewing date · Cairo',
          ar: 'موعد المعاينة · القاهرة',
          type: 'datetime-local',
        },
        {
          key: 'followUpAt',
          en: 'Next follow-up · Cairo',
          ar: 'المتابعة القادمة · القاهرة',
          type: 'datetime-local',
        },
      ]);
      void this.searchChoices();
    }
    if (mode === 'book') {
      const selectedProperty = !!row;
      this.bookStep.set(selectedProperty ? 'client' : 'property');
      this.form = {
        propertyId: row?.id ?? '',
        purpose: row?.data.purpose === 'sale' ? 'sale' : 'rent',
        clientId: '',
        notes: '',
      };
      this.fields.set([
        {
          key: 'purpose',
          en: 'Purpose',
          ar: 'الغرض',
          options: purposes.filter(
            (p) =>
              p[0] !== 'both' && (!row || row.data.purpose === 'both' || p[0] === row.data.purpose),
          ),
        },
        { key: 'notes', en: 'Agreement notes', ar: 'ملاحظات الاتفاق', type: 'textarea' },
      ]);
      void this.searchChoices();
    }
    if (mode === 'close') {
      this.form = {
        price: '',
        leaseStart: '',
        leaseEnd: '',
        contractUrl: '',
        notes: row.notes ?? '',
      };
      this.fields.set([
        {
          key: 'price',
          en: row.purpose === 'rent' ? 'Agreed monthly rent · EGP' : 'Final sale price · EGP',
          ar:
            row.purpose === 'rent'
              ? 'الإيجار الشهري المتفق عليه · جنيه'
              : 'سعر البيع النهائي · جنيه',
          type: 'money',
          required: true,
        },
        ...(row.purpose === 'rent'
          ? [
              {
                key: 'leaseStart',
                en: 'Lease start',
                ar: 'بداية الإيجار',
                type: 'date',
                required: true,
              },
              {
                key: 'leaseEnd',
                en: 'Lease end · available again on this date',
                ar: 'نهاية الإيجار · متاح مجددًا في هذا التاريخ',
                type: 'date',
                required: true,
              },
            ]
          : []),
        {
          key: 'contractUrl',
          en: 'Contract link · optional HTTPS',
          ar: 'رابط العقد · HTTPS اختياري',
        },
        { key: 'notes', en: 'Notes', ar: 'الملاحظات', type: 'textarea' },
      ]);
    }
    if (mode === 'cancel') {
      this.form = { reason: '' };
      this.fields.set([
        {
          key: 'reason',
          en: 'Cancellation reason',
          ar: 'سبب الإلغاء',
          type: 'textarea',
          required: true,
        },
      ]);
    }
    if (mode === 'renew') {
      this.form = { leaseEnd: row.leaseEnd };
      this.fields.set([
        {
          key: 'leaseEnd',
          en: 'New lease end',
          ar: 'نهاية الإيجار الجديدة',
          type: 'date',
          required: true,
        },
      ]);
    }
  }
  staffOptions() {
    return this.options().staff.map((s: any) => [s.id, s.name, s.name] as [string, string, string]);
  }
  formTitle() {
    const key = this.mode()!;
    if (key === 'book' && this.bookStep() === 'property')
      return this.t('Choose a property to book', 'اختر العقار المراد حجزه');
    return this.t(
      {
        client: 'Client',
        property: 'Office property',
        activity: 'Client activity / viewing',
        book: 'Book property for your client',
        close: 'Close deal',
        cancel: 'Cancel booking',
        renew: 'Renew lease',
      }[key],
      {
        client: 'بيانات العميل',
        property: 'عقار المكتب',
        activity: 'تواصل / معاينة العميل',
        book: 'حجز العقار لعميلك',
        close: 'إغلاق الصفقة',
        cancel: 'إلغاء الحجز',
        renew: 'تجديد الإيجار',
      }[key],
    );
  }
  scheduleChoiceSearch() {
    if (this.choiceSearchTimer) clearTimeout(this.choiceSearchTimer);
    this.choiceGeneration++;
    this.choiceLoading.set(false);
    this.choicePage.set(1);
    this.choiceTotal.set(0);
    this.choiceSearchTimer = setTimeout(() => {
      this.choiceSearchTimer = undefined;
      void this.searchChoices();
    }, 250);
  }
  choiceHasMore() {
    return this.choicePage() * this.choicePageSize < this.choiceTotal();
  }
  choiceResultCount() {
    return Math.min(this.choicePage() * this.choicePageSize, this.choiceTotal());
  }
  async searchChoices(loadMore = false) {
    const mode = this.mode();
    if (mode !== 'book' && mode !== 'activity') return;
    if (this.choiceSearchTimer) {
      clearTimeout(this.choiceSearchTimer);
      this.choiceSearchTimer = undefined;
      loadMore = false;
    }
    const generation = ++this.choiceGeneration;
    const page = loadMore ? this.choicePage() + 1 : 1;
    this.choiceLoading.set(true);
    try {
      const bookingPropertySearch = mode === 'book' && this.bookStep() === 'property';
      const path = mode === 'book' && !bookingPropertySearch ? 'clients' : 'properties';
      const q = new URLSearchParams({
        q: this.lookup.trim(),
        page: String(page),
        limit: String(this.choicePageSize),
      });
      if (bookingPropertySearch) q.set('status', 'available');
      if (mode === 'book' && !bookingPropertySearch && this.options().scope !== 'company')
        q.set('ownerId', this.auth.user()!.id);
      const r = await this.api(path + '?' + q);
      if (this.mode() !== mode || generation !== this.choiceGeneration) return;
      const selected = this.choices().find(
        (x) =>
          x.id ===
          (mode === 'book'
            ? this.bookStep() === 'property'
              ? this.form.propertyId
              : this.form.clientId
            : this.form.propertyId),
      );
      const items = loadMore
        ? [
            ...this.choices(),
            ...r.items.filter((x: any) => !this.choices().some((c) => c.id === x.id)),
          ]
        : r.items;
      this.choices.set(
        selected && !items.some((x: any) => x.id === selected.id) ? [selected, ...items] : items,
      );
      this.choicePage.set(page);
      this.choiceTotal.set(r.total);
    } catch (e) {
      if (generation === this.choiceGeneration) this.error.set((e as Error).message);
    } finally {
      if (generation === this.choiceGeneration) this.choiceLoading.set(false);
    }
  }
  chooseBookingProperty(id: string) {
    const property = this.choices().find((x) => x.id === id);
    if (!property) return;
    this.target.set(property);
    this.form.propertyId = property.id;
    this.form.purpose = property.data.purpose === 'sale' ? 'sale' : 'rent';
    this.form.clientId = '';
    this.bookStep.set('client');
    this.choices.set([]);
    this.choicePage.set(1);
    this.choiceTotal.set(0);
    this.lookup = '';
    this.fields.set([
      {
        key: 'purpose',
        en: 'Purpose',
        ar: 'الغرض',
        options: purposes.filter(
          (p) =>
            p[0] !== 'both' && (property.data.purpose === 'both' || p[0] === property.data.purpose),
        ),
      },
      { key: 'notes', en: 'Agreement notes', ar: 'ملاحظات الاتفاق', type: 'textarea' },
    ]);
    void this.searchChoices();
  }
  changeBookingProperty() {
    if (this.saving()) return;
    this.target.set(null);
    this.form.propertyId = '';
    this.form.clientId = '';
    this.bookStep.set('property');
    this.choices.set([]);
    this.choicePage.set(1);
    this.choiceTotal.set(0);
    this.lookup = '';
    void this.searchChoices();
  }
  async recommend() {
    const row = this.detail();
    if (!row || this.matching()) return;
    this.matching.set(true);
    this.error.set('');
    try {
      this.matches.set(
        await this.api('clients/' + row.id + '/recommendations?purpose=' + this.matchPurpose),
      );
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.matching.set(false);
    }
  }
  bookMatch(match: any) {
    const client = this.detail();
    this.begin('book', match.property);
    this.form.clientId = client.id;
    this.choices.set([client]);
  }
  private lines(v: any) {
    return String(v ?? '')
      .split(/[\n,]/)
      .map((x) => x.trim())
      .filter(Boolean);
  }
  private amount(v: any) {
    return v == null || v === '' ? null : minorAmount(String(v));
  }
  payload() {
    const f = this.form,
      mode = this.mode();
    if (mode === 'client') {
      const nullable = (v: any) => (v === '' || v == null ? null : Number(v));
      return {
        name: f.name,
        phone: f.phone,
        email: f.email || '',
        source: f.source,
        status: f.status,
        ...(f.ownerId ? { ownerId: f.ownerId } : {}),
        followUpAt: f.followUpAt || null,
        needs: {
          purpose: f.purpose,
          areas: this.lines(f.areas),
          projectIds: f.projectIds ?? [],
          type: f.type || '',
          furnishing: f.furnishing || '',
          saleBudgetFromMinor: this.amount(f.saleBudgetFrom),
          saleBudgetToMinor: this.amount(f.saleBudgetTo),
          rentBudgetFromMinor: this.amount(f.rentBudgetFrom),
          rentBudgetToMinor: this.amount(f.rentBudgetTo),
          minBedrooms: nullable(f.minBedrooms),
          minBathrooms: nullable(f.minBathrooms),
          minArea: nullable(f.minArea),
          maxArea: nullable(f.maxArea),
          moveIn: f.moveIn || null,
        },
      };
    }
    if (mode === 'property') {
      const d: any = {};
      for (const key of [
        'title',
        'ownerName',
        'cityId',
        'areaName',
        'address',
        'groupName',
        'buildingNumber',
        'unitNumber',
        'type',
        'furnishing',
        'finish',
        'description',
        'additions',
      ])
        d[key] = f[key] ?? '';
      if (f.listingType !== 'both') d.listingType = f.listingType;
      d.purpose =
        f.listingType === 'both'
          ? 'both'
          : String(f.listingType).startsWith('sale_')
            ? 'sale'
            : 'rent';
      if (f.listingType === 'rent_furnished') d.furnishing = 'furnished';
      for (const key of ['bedrooms', 'bathrooms', 'area', 'floor'])
        d[key] = f[key] === '' || f[key] == null ? null : Number(f[key]);
      Object.assign(d, {
        ownerPhones: [String(f.ownerPhone ?? '').trim()],
        photos: String(f.photos ?? '')
          .split('\n')
          .map((x) => x.trim())
          .filter(Boolean),
        saleMinor: d.purpose !== 'rent' ? this.amount(f.salePrice) : null,
        downPaymentMinor: f.listingType === 'sale_installments' ? this.amount(f.downPayment) : null,
        rentMinor: d.purpose !== 'sale' ? this.amount(f.rentPrice) : null,
        depositMinor: d.purpose !== 'sale' ? this.amount(f.deposit) : null,
        minLeaseMonths: d.purpose !== 'sale' ? Number(f.minLeaseMonths) : 1,
        garden: !!f.garden,
        gardenArea:
          f.garden && f.gardenArea !== '' && f.gardenArea != null ? Number(f.gardenArea) : null,
        immediateDelivery: !!f.immediateDelivery,
        deliveryYear:
          f.immediateDelivery || f.deliveryYear === '' || f.deliveryYear == null
            ? null
            : Number(f.deliveryYear),
        availableOn: f.availableOn || null,
        verifiedOn: f.verifiedOn || null,
        negotiable: !!f.negotiable,
      });
      for (const key of ['responsibleId', 'duplicateReason']) if (f[key]) d[key] = f[key];
      if (['available', 'withdrawn', 'sold'].includes(f.status)) d.status = f.status;
      return d;
    }
    if (mode === 'activity')
      return {
        kind: f.kind,
        notes: f.notes,
        outcome: f.outcome || '',
        propertyId: f.propertyId || null,
        scheduledAt: f.scheduledAt || null,
        followUpAt: f.followUpAt || null,
      };
    if (mode === 'book')
      return {
        propertyId: this.target().id,
        propertyVersion: this.target().version,
        clientId: f.clientId,
        purpose: f.purpose,
        notes: f.notes || '',
      };
    if (mode === 'close')
      return {
        action: 'close',
        priceMinor: this.amount(f.price),
        ...(this.target().purpose === 'rent'
          ? { leaseStart: f.leaseStart, leaseEnd: f.leaseEnd }
          : {}),
        contractUrl: f.contractUrl || '',
        notes: f.notes || '',
      };
    if (mode === 'cancel') return { action: 'cancel', reason: f.reason };
    return { action: 'renew', leaseEnd: f.leaseEnd };
  }
  async save() {
    if (this.saving()) return;
    this.error.set('');
    try {
      const data = this.payload(),
        row = this.target(),
        mode = this.mode();
      const path =
        mode === 'client'
          ? 'clients' + (row ? '/' + row.id : '')
          : mode === 'property'
            ? 'properties' + (row ? '/' + row.id : '')
            : mode === 'activity'
              ? 'clients/' + row.id + '/activities'
              : mode === 'book'
                ? 'bookings'
                : 'deals/' + row.id;
      const signature = JSON.stringify([path, data, row?.version]);
      if (signature !== this.signature) {
        this.signature = signature;
        this.requestId = crypto.randomUUID();
      }
      this.saving.set(true);
      await this.api(path, {
        requestId: this.requestId,
        data,
        ...(row && mode !== 'book' ? { version: row.version } : {}),
      });
      this.mode.set(null);
      this.notice.set(this.t('Saved successfully.', 'تم الحفظ بنجاح.'));
      this.matches.set(null);
      await this.load();
      if (this.detail() && ['clients', 'properties'].includes(this.view))
        await this.openDetail(this.detail().id);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  readonly whatsappIcon = WHATSAPP_ICON;
  /** The public page exists only while the property is offered. */
  shareable(d: any) {
    return d.status === 'available' || d.status === 'booked';
  }
  readonly sharing = signal(false);
  readonly shareNote = signal('');
  /** Kept for a tap when the browser blocked the new tab. */
  readonly shareLink = signal('');
  /** Send a link to the property's public page (photos and description only)
   * through WhatsApp. */
  async shareProperty(d: any) {
    if (this.sharing()) return;
    this.shareNote.set('');
    this.shareLink.set('');
    this.sharing.set(true);
    // Opened during the tap, before any waiting, so it is not blocked as a popup.
    const tab = window.open('', '_blank');
    try {
      const { path } = await this.api('properties/' + d.id + '/share', {});
      const description = String(d.data.description ?? '').trim();
      const text = [description.slice(0, 1500), this.config.apiUrl + path]
        .filter(Boolean)
        .join('\n\n');
      const link = 'https://wa.me/?text=' + encodeURIComponent(text);
      if (tab) {
        tab.opener = null;
        tab.location.href = link;
      } else {
        this.shareLink.set(link);
      }
    } catch (e) {
      tab?.close();
      this.shareNote.set((e as Error).message);
    } finally {
      this.sharing.set(false);
    }
  }
  showProperty(id: string) {
    void this.router.navigate(['/company/office/properties', id]);
  }
  async uploadFiles(event: Event, kind: 'photo' | 'contract') {
    const files = Array.from((event.target as HTMLInputElement).files ?? []);
    if (!files.length || this.saving()) return;
    if (kind === 'photo' && this.lines(this.form.photos).length + files.length > 20) {
      this.error.set(this.t('Up to 20 photos per property.', 'الحد الأقصى ٢٠ صورة للعقار.'));
      return;
    }
    this.saving.set(true);
    this.error.set('');
    try {
      for (const file of files) {
        const form = new FormData();
        form.set('requestId', crypto.randomUUID());
        form.set('kind', kind);
        form.set('file', file);
        if (kind === 'contract') form.set('clientId', this.target().client.id);
        const r = await this.api('media', form);
        const url = this.config.apiUrl + r.path;
        if (kind === 'photo') this.form.photos = [this.form.photos, url].filter(Boolean).join('\n');
        else this.form.contractUrl = url;
      }
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
      (event.target as HTMLInputElement).value = '';
    }
  }
  canAct(row: any) {
    return (
      this.canBook() &&
      (this.options().scope === 'company' || row.owner.id === this.auth.user()?.id)
    );
  }
}
