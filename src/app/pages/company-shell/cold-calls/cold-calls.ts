import { RowSelection } from '../../../shared/row-selection';
import { Pager } from '../../../shared/pager';
import { PersonPicker } from '../../../shared/person-picker';
import {
  Component,
  DestroyRef,
  HostListener,
  computed,
  inject,
  output,
  signal,
} from '@angular/core';
import { EMBEDDED_PANEL } from '../embedded-panel';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../auth.service';
import { RUNTIME_CONFIG } from '../../../runtime-config';
import { CompanyUiState } from '../company-ui-state';
import { activityTone } from '../activity-tone';
import { STAGE_NAMES } from '../../../sales-api.service';
import { VoiceNote } from '../../../shared/voice-note';
import { VoiceRecorder, clock } from '../../../shared/voice-recorder';
/** One sheet of an uploaded import file: its columns, whether to import it, and its mapping. */
type ImportSheet = {
  index: number;
  name: string;
  columns: { index: number; label: string | null }[];
  sample: string[][];
  totalRows: number;
  usable: boolean;
  on: boolean;
  nameColumn: string;
  phoneColumn: string;
  projectColumn: string;
};
type ImportJob = {
  id: string;
  fileName: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  progress: number;
  error?: string;
  result?: {
    imported: number;
    duplicates: number;
    rejected: number;
    errors: { sheet?: string; row: number; reason: string }[];
  };
};

@Component({
  selector: 'app-cold-calls',
  imports: [Pager, PersonPicker, FormsModule, RouterLink, VoiceNote],
  templateUrl: './cold-calls.html',
  styleUrls: [
    '../../admin-shell/admin-ui.scss',
    '../../admin-shell/admin-table.scss',
    '../company-ui.scss',
    '../activity-feed.scss',
    './cold-calls.scss',
  ],
})
export class ColdCalls {
  readonly auth = inject(AuthService);
  readonly ui = inject(CompanyUiState);
  readonly config = inject(RUNTIME_CONFIG);
  t(en: string, ar: string) {
    return this.ui.lang() === 'ar' ? ar : en;
  }
  readonly canReadTasks = computed(
    () => this.auth.user()?.permissions.includes('tasks.read') ?? false,
  );
  readonly canManageTasks = computed(
    () => this.auth.user()?.permissions.includes('tasks.manage') ?? false,
  );
  /** Tasks about the open cold call; the "Next step" is the earliest open one. */
  readonly coldTasks = signal<any[]>([]);
  readonly coldTaskTotal = signal(0);
  readonly nextColdTask = computed(
    () =>
      [...this.coldTasks()]
        .filter((t) => t.status === 'open')
        .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))[0] ?? null,
  );
  readonly canManage = computed(
    () => this.auth.user()?.permissions.includes('leads.manage') ?? false,
  );
  readonly rows = signal<any[]>([]);
  readonly total = signal(0);
  /** Cold calls per request (the API's maximum). */
  readonly pageSize = 100;
  readonly page = signal(1);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly leadId = signal('');
  readonly uploading = signal(false);
  readonly preview = signal<any>(null);
  readonly importJobs = signal<ImportJob[]>([]);
  readonly importStatusError = signal(false);
  private readonly destroyRef = inject(DestroyRef);
  private importPoll?: ReturnType<typeof setTimeout>;
  private importPollRunning = false;
  readonly owners = signal<any[]>([]);
  readonly summary = signal<any>({});
  readonly options = signal<any>({ scope: 'own', canAssign: false });
  readonly detail = signal<any>(null);
  /** The lime row the drawer belongs to, and the fade after it closes. */
  readonly rowSel = new RowSelection();
  /** The row the panel was opened from (the history endpoint's item lacks owner and permission flags). */
  private openedRow: any = null;
  /** Panel item: the list row (owner, canMarkPotential, canOpenLead…) overlaid with the fresh detail. */
  readonly panelRow = computed(() => {
    const d = this.detail();
    if (!d) return null;
    const row = this.rows().find((r: any) => r.id === d.item.id) ?? (this.openedRow?.id === d.item.id ? this.openedRow : {});
    return { ...row, ...d.item };
  });
  // ---- side panel v2: tabs, docked composer, ⋯ menu ----
  readonly ar = computed(() => this.ui.lang() === 'ar');
  readonly panelTab = signal<'overview' | 'activity' | 'tasks'>('overview');
  readonly compOpen = signal(false);
  readonly menuOpen = signal(false);
  private readonly outcomeColors: Record<string, string> = {
    answered: '#8DBA2E',
    no_answer: '#A1A1A6',
    whatsapp: '#25A55F',
    busy: '#E0A23B',
    switched_off: '#7A7A80',
    wrong_number: '#E5533D',
    not_interested: '#B4321F',
    closed_outside: '#6B4A10',
    interested: '#4A7BE0',
    callback: '#E0A23B',
  };
  outcomeColor(key: string | null) {
    return (key && this.outcomeColors[key]) || '#A1A1A6';
  }
  /** Glyph in the timeline dot, by activity tone. */
  evIcon(tone: string) {
    return (
      ({ call: '✆', comment: '“', voice: '♪', callback: '◷', assign: '↻', status: '↻', task: '✓' } as Record<string, string>)[tone] ?? '•'
    );
  }
  /** Manager actions in the panel's ⋯ menu, same rules as the row buttons. */
  coldMenu(item: any): ('assign' | 'revoke')[] {
    const out: ('assign' | 'revoke')[] = [];
    if (item.leadId || item.pipelineStatus) return out;
    if (this.options().canAssign) out.push('assign');
    if (this.options().canDistribute && item.ownerId) out.push('revoke');
    return out;
  }
  coldMenuGo(m: 'assign' | 'revoke', item: any) {
    this.menuOpen.set(false);
    if (m === 'assign') this.openAssignment(item);
    else void this.revoke([item]);
  }
  openComposer(item: any) {
    if ((item.leadId || item.pipelineStatus) && this.activityMode !== 'comment')
      this.setActivityMode('comment');
    this.compOpen.set(true);
  }
  closeComposer() {
    if (this.voice.recording()) this.voice.cancel();
    this.compOpen.set(false);
  }
  /** After a save from the composer: close it and show the timeline. */
  private savedFromPanel() {
    this.compOpen.set(false);
    this.panelTab.set('activity');
  }
  readonly selected = signal<string[]>([]);
  readonly historyLoading = signal(false);
  callback = 'all';
  view = 'all';
  outcomeFilter = '';
  sourceFilter = '';
  /** Sales team filter: contacts owned by the team's members or its leader. */
  teamFilter = '';
  /** Free text naming where the uploaded list came from. */
  source = '';
  readonly sources = signal<string[]>([]);
  filterOwner = '';
  /** One form: log a call, reschedule the callback, or just comment. */
  activityMode: 'call' | 'follow_up' | 'comment' = 'call';
  comment = '';
  private commentRequest = '';
  callOutcome = 'no_answer';
  notes = '';
  followUpAt = '';
  historyPage = 1;
  assignOwner = '';
  readonly assignOpen = signal(false);
  private activityRequest = '';
  private assignmentRequest = '';
  private detailSerial = 0;
  readonly outcomes: { key: string; en: string; ar: string }[] = [
    { key: 'answered', en: 'Answered', ar: 'رد' },
    { key: 'no_answer', en: 'No answer', ar: 'لا يرد' },
    { key: 'whatsapp', en: 'WhatsApp', ar: 'واتساب' },
    { key: 'busy', en: 'Busy', ar: 'مشغول' },
    { key: 'switched_off', en: 'Switched off', ar: 'مغلق' },
    { key: 'wrong_number', en: 'Wrong number', ar: 'رقم غير صحيح' },
    { key: 'not_interested', en: 'Not interested', ar: 'غير مهتم' },
    { key: 'closed_outside', en: 'Closed outside', ar: 'اتقفل برّه' },
    { key: 'interested', en: 'Interested', ar: 'مهتم' },
    { key: 'callback', en: 'Callback requested', ar: 'طلب إعادة الاتصال' },
  ];
  outcomeLabel(key: string | null) {
    const v = this.outcomes.find((x) => x.key === key);
    return v ? this.t(v.en, v.ar) : this.t('Not called', 'لم يتم الاتصال');
  }
  pipelineStatusLabel(status: string) {
    return (STAGE_NAMES[this.ui.lang() === 'ar' ? 'ar' : 'en'] as Record<string, string>)[status];
  }
  readonly tone = activityTone;
  activityLabel(kind: string) {
    return (
      {
        call: this.t('Call', 'مكالمة'),
        note: this.t('Comment', 'تعليق'),
        follow_up: this.t('Callback updated', 'تعديل المتابعة'),
        assigned: this.t('Assignment', 'إسناد'),
        unassigned: this.t('Assignment removed', 'إلغاء الإسناد'),
        converted: this.t('Converted to lead', 'تحويل إلى عميل'),
        pipeline_status: this.t('Moved on pipeline', 'تحريك في البايبلاين'),
      }[kind] ?? kind
    );
  }
  date(value: string | null) {
    return value
      ? new Intl.DateTimeFormat(this.ui.lang() === 'ar' ? 'ar-EG' : 'en-GB', {
          timeZone: 'Africa/Cairo',
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(new Date(value))
      : '—';
  }
  localDate(value: string | null) {
    if (!value) return '';
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(value));
    const get = (k: string) => parts.find((p) => p.type === k)?.value;
    return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
  }
  async loadOptions() {
    if (this.embedded) return;
    try {
      const r = await this.auth.request('/api/v1/cold-calls/options');
      this.options.set(r);
      this.owners.set(r.owners ?? []);
      this.sources.set(r.sources ?? []);
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }
  setCallback(value: string) {
    this.callback = value;
    this.status = 'open';
    this.apply();
  }
  toggleSelected(id: string, checked: boolean) {
    this.selected.update((ids) =>
      checked ? [...new Set([...ids, id])] : ids.filter((x) => x !== id),
    );
  }
  selectPage(checked: boolean) {
    this.selected.set(
      checked
        ? this.rows()
            .filter((r) => !r.leadId && !r.pipelineStatus)
            .map((r) => r.id)
        : [],
    );
  }
  readonly whatsappOpen = signal(false);
  readonly bulkNotice = signal('');
  whatsappMessage = '';
  selectedRows() {
    const ids = new Set(this.selected());
    return this.rows().filter((r) => ids.has(r.id));
  }
  bulkAssign() {
    this.whatsappOpen.set(false);
    this.openAssignment();
  }
  closeAssignment() {
    if (!this.saving()) this.assignOpen.set(false);
  }
  readonly distributeOpen = signal(false);
  distributeSource = '';
  distributeTarget: 'agent' | 'team' = 'agent';
  distributeOwner = '';
  distributeTeam = '';
  /** For a team: all to the leader, or split evenly among the members. */
  distributeSplit: 'leader' | 'members' | 'all' = 'leader';
  distributeDays = 1;
  /** How many contacts to hand out; empty means all available. */
  distributeCount: number | null = null;
  private distributeRequest = '';
  /** Hand a source's unassigned contacts to an agent or a team for some days. */
  async openDistribute() {
    this.whatsappOpen.set(false);
    this.error.set('');
    this.distributeSource = this.sourceFilter;
    this.distributeTarget = 'agent';
    this.distributeOwner = '';
    this.distributeTeam = '';
    this.distributeSplit = 'leader';
    this.distributeDays = 1;
    this.distributeCount = null;
    this.distributeChanged();
    this.distributeOpen.set(true);
    await this.loadOptions();
  }
  distributeChanged() {
    this.distributeRequest = crypto.randomUUID();
  }
  closeDistribute() {
    if (!this.saving()) this.distributeOpen.set(false);
  }
  availableFor(source: string): number {
    return this.options().distributable?.find((s: any) => s.source === source)?.available ?? 0;
  }
  countValid() {
    const n = this.distributeCount;
    return (
      n === null ||
      (n as unknown) === '' ||
      (Number.isInteger(n) && n >= 1 && n <= this.availableFor(this.distributeSource))
    );
  }
  canDistributeNow() {
    return (
      this.availableFor(this.distributeSource) > 0 &&
      this.countValid() &&
      !!(this.distributeTarget === 'agent' ? this.distributeOwner : this.distributeTeam) &&
      Number.isInteger(this.distributeDays) &&
      this.distributeDays >= 1 &&
      this.distributeDays <= 365
    );
  }
  async distribute() {
    if (this.saving() || !this.canDistributeNow()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      const r = await this.auth.request('/api/v1/cold-calls/distribute', {
        requestId: this.distributeRequest,
        source: this.distributeSource,
        days: this.distributeDays,
        ...(this.distributeCount ? { count: this.distributeCount } : {}),
        ...(this.distributeTarget === 'agent'
          ? { ownerId: this.distributeOwner }
          : { teamId: this.distributeTeam, split: this.distributeSplit }),
      });
      this.distributeOpen.set(false);
      this.leadId.set('');
      this.notice.set(
        r.assigned +
          this.t(' contacts distributed until ', ' جهة اتصال تم توزيعها حتى ') +
          this.date(r.expiresAt) +
          ((r.perOwner?.length ?? 0) > 1
            ? ' (' + r.perOwner.map((x: any) => `${x.ownerName}: ${x.assigned}`).join('، ') + ')'
            : ''),
      );
      await Promise.all([this.load(), this.loadOptions()]);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  private revokeRequest = { key: '', id: '' };
  /** Take contacts back from their salesperson; they become unassigned. */
  async revoke(rows: any[] = this.selectedRows()) {
    const items = rows
      .filter((r) => r.ownerId && !r.leadId && !r.pipelineStatus)
      .map((r) => ({ id: r.id, version: r.version }));
    if (this.saving() || !items.length) return;
    // A retry of the same revoke must reuse its request id.
    const key = JSON.stringify(items);
    if (this.revokeRequest.key !== key) this.revokeRequest = { key, id: crypto.randomUUID() };
    this.saving.set(true);
    this.error.set('');
    try {
      const r = await this.auth.request('/api/v1/cold-calls/revoke', {
        requestId: this.revokeRequest.id,
        items,
      });
      this.whatsappOpen.set(false);
      this.leadId.set('');
      this.notice.set(r.revoked + this.t(' contacts unassigned', ' جهة اتصال بدون إسناد'));
      await Promise.all([this.load(), this.loadOptions()]);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  toggleWhatsapp() {
    this.whatsappOpen.update((open) => !open);
  }
  whatsappLink(row: { phone: string }) {
    const text = this.whatsappMessage.trim();
    return (
      'https://wa.me/' +
      row.phone.replace(/[^\d]/g, '') +
      (text ? '?text=' + encodeURIComponent(text) : '')
    );
  }
  async copyRows() {
    const rows = this.selectedRows();
    const text = rows
      .map((r) => [r.name, r.phone, this.outcomeLabel(r.outcome), r.owner ?? ''].join('\t'))
      .join('\n');
    try {
      await navigator.clipboard.writeText(text);
      this.flash(rows.length + ' ' + this.t('rows copied', 'صف تم نسخه'));
    } catch {
      this.error.set(this.t('Could not copy to clipboard', 'تعذر النسخ إلى الحافظة'));
    }
  }
  private flash(message: string) {
    this.bulkNotice.set(message);
    setTimeout(() => {
      if (this.bulkNotice() === message) this.bulkNotice.set('');
    }, 2500);
  }
  clearSelection() {
    this.selected.set([]);
    this.whatsappOpen.set(false);
    this.assignOpen.set(false);
    this.bulkNotice.set('');
  }
  openAssignment(row?: any) {
    if (row) this.selected.set([row.id]);
    this.assignOwner = '';
    this.assignmentRequest = crypto.randomUUID();
    this.assignOpen.set(true);
  }
  async assign() {
    if (!this.assignOwner || !this.selected().length || this.saving()) return;
    const items = this.rows()
      .filter((r) => this.selected().includes(r.id))
      .map((r) => ({ id: r.id, version: r.version }));
    if (!items.length) return;
    this.saving.set(true);
    this.error.set('');
    try {
      await this.auth.request('/api/v1/cold-calls/assign', {
        requestId: this.assignmentRequest,
        items,
        ownerId: this.assignOwner,
      });
      this.assignOpen.set(false);
      this.notice.set(
        this.t(
          'Assignment saved. Callback dates and call history are preserved.',
          'تم الإسناد مع الاحتفاظ بمواعيد المتابعة وسجل المكالمات.',
        ),
      );
      this.leadId.set('');
      await this.load();
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  async openDetail(row: any, mode: 'call' | 'follow_up' = 'call') {
    const n = ++this.detailSerial;
    if (row?.id && this.rowSel.open() !== row.id) {
      this.panelTab.set(mode === 'follow_up' ? 'activity' : 'overview');
      this.compOpen.set(mode === 'follow_up');
    }
    this.menuOpen.set(false);
    if (row?.id) this.rowSel.select(row.id);
    this.openedRow = row;
    this.historyLoading.set(true);
    this.error.set('');
    this.notice.set('');
    this.leadId.set('');
    this.historyPage = 1;
    this.comment = '';
    this.commentChanged();
    try {
      const r = await this.auth.request('/api/v1/cold-calls/' + row.id + '/history?page=1');
      if (n === this.detailSerial) {
        this.detail.set(r);
        this.coldTasks.set([]);
        this.coldTaskTotal.set(0);
        if (this.canReadTasks() && !r.item.leadId) void this.loadColdTasks(row.id, n);
        // A contact on the pipeline (or a converted one) only takes comments.
        this.setActivityMode(r.item.leadId || r.item.pipelineStatus ? 'comment' : mode);
      }
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      if (n === this.detailSerial) this.historyLoading.set(false);
    }
  }
  async loadColdTasks(id: string, n = this.detailSerial) {
    try {
      const r = await this.auth.request(
        '/api/v1/tasks?' + new URLSearchParams({ coldCallId: id, status: 'all', limit: '10' }),
      );
      if (n === this.detailSerial) {
        this.coldTasks.set(r.items);
        this.coldTaskTotal.set(r.total);
      }
    } catch {
      // The box stays empty; the rest of the drawer still works.
    }
  }
  taskDay(s: string) {
    return new Intl.DateTimeFormat(this.ui.lang() === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', {
      timeZone: 'Africa/Cairo',
      dateStyle: 'medium',
    }).format(new Date(s + 'T12:00:00Z'));
  }
  taskTitle(t: any) {
    return t.title?.[this.ui.lang() === 'ar' ? 'ar' : 'en'] || t.title?.en || '';
  }
  openRow(row: any) {
    if (!this.saving() && !this.historyLoading()) void this.openDetail(row);
  }
  @HostListener('document:keydown.escape')
  closeOnEscape() {
    if (this.menuOpen()) return this.menuOpen.set(false);
    if (this.detail() && !this.assignOpen() && !this.distributeOpen()) this.closeDetail();
  }
  closeDetail() {
    if (this.saving()) return;
    this.detailSerial++;
    this.rowSel.clear();
    this.detail.set(null);
    if (this.embedded) this.closed.emit();
  }
  setActivityMode(mode: 'call' | 'follow_up' | 'comment') {
    this.activityMode = mode;
    this.callOutcome = 'no_answer';
    this.notes = '';
    this.followUpAt = mode === 'follow_up' ? this.localDate(this.detail()?.item.followUpAt) : '';
    this.activityRequest = crypto.randomUUID();
  }
  outcomeChanged() {
    if (['wrong_number', 'not_interested', 'closed_outside'].includes(this.callOutcome))
      this.followUpAt = '';
  }
  async saveActivity(cancelCallback = false) {
    const d = this.detail();
    if (!d || this.saving()) return;
    if (this.activityMode === 'comment') {
      this.comment = this.notes;
      return this.addComment();
    }
    if (this.activityMode === 'call' && this.callOutcome === 'answered' && !this.notes.trim()) {
      this.error.set(
        this.t('Write what the contact said on the call.', 'اكتب العميل قال إيه في المكالمة.'),
      );
      return;
    }
    if (this.activityMode === 'call' && this.callOutcome === 'callback' && !this.followUpAt) {
      this.error.set(this.t('Choose a callback date and time.', 'اختر موعد إعادة الاتصال.'));
      return;
    }
    if (this.activityMode === 'follow_up' && !cancelCallback && !this.followUpAt) return;
    this.saving.set(true);
    this.error.set('');
    const kind = this.activityMode;
    const b: any = { requestId: this.activityRequest, version: d.item.version };
    if (kind === 'call')
      Object.assign(b, {
        outcome: this.callOutcome,
        notes: this.notes.trim(),
        followUpAt: this.followUpAt || null,
      });
    else
      Object.assign(b, {
        followUpAt: cancelCallback ? null : this.followUpAt,
        notes: this.notes.trim(),
      });
    try {
      const saved: any = await this.auth.request(
        '/api/v1/cold-calls/' + d.item.id + '/' + { call: 'calls', follow_up: 'follow-up' }[kind],
        b,
      );
      // Not interested sends it back to the manager who handed it out.
      if (saved?.returned && !this.options().canDistribute) {
        this.detailSerial++;
        this.rowSel.clear();
        this.detail.set(null);
        this.notice.set(
          this.t(
            'Saved. It went back to the manager who handed it out.',
            'تم الحفظ. رجعت للمدير اللي وزعها.',
          ),
        );
        if (this.embedded) this.closed.emit();
        await this.load();
        return;
      }
      this.detail.set(
        await this.auth.request('/api/v1/cold-calls/' + d.item.id + '/history?page=1'),
      );
      this.historyPage = 1;
      this.setActivityMode(kind);
      this.savedFromPanel();
      this.notice.set(this.t('Call activity saved.', 'تم حفظ المتابعة.'));
      this.leadId.set('');
      await this.load();
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  commentChanged() {
    this.commentRequest = crypto.randomUUID();
  }
  /** The newest loaded entry that carries a written comment. */
  latestComment() {
    return this.detail()?.history.find((a: any) => a.notes) ?? null;
  }
  // ---- voice comments ----
  readonly voice = new VoiceRecorder();
  readonly clock = clock;
  readonly canRecord = VoiceRecorder.supported();
  async startVoice() {
    this.error.set('');
    try {
      await this.voice.start();
    } catch {
      this.error.set(
        this.t('Allow microphone access to record.', 'اسمح بالوصول للميكروفون للتسجيل.'),
      );
    }
  }
  /** Uploads the recording; the server saves it and its transcript as a comment. */
  async sendVoice() {
    const d = this.detail();
    const r = await this.voice.stop();
    if (!d || !r || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      const b = new FormData();
      b.append('requestId', crypto.randomUUID());
      b.append('version', String(d.item.version));
      b.append('durationMs', String(Math.min(r.durationMs, 600000)));
      b.append('file', r.blob, r.fileName);
      await this.auth.request('/api/v1/cold-calls/' + d.item.id + '/voice-notes', b);
      this.detail.set(
        await this.auth.request('/api/v1/cold-calls/' + d.item.id + '/history?page=1'),
      );
      this.historyPage = 1;
      this.savedFromPanel();
      this.notice.set(this.t('Voice note saved.', 'تم حفظ الرسالة الصوتية.'));
      await this.load();
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  voicePath(id: string, a: any) {
    return '/api/v1/cold-calls/' + id + '/voice-notes/' + a.details?.voiceNoteId + '/audio';
  }
  async addComment() {
    const d = this.detail();
    const text = this.comment.trim();
    if (!d || !text || this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      await this.auth.request('/api/v1/cold-calls/' + d.item.id + '/notes', {
        requestId: this.commentRequest,
        version: d.item.version,
        notes: text,
      });
      this.comment = '';
      this.notes = '';
      this.commentChanged();
      this.detail.set(
        await this.auth.request('/api/v1/cold-calls/' + d.item.id + '/history?page=1'),
      );
      this.historyPage = 1;
      this.savedFromPanel();
      this.notice.set(this.t('Comment saved.', 'تم حفظ التعليق.'));
      await this.load();
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  /** Load the next history page as the panel nears its bottom. */
  historyScrolled(event: Event) {
    const el = event.target as HTMLElement;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 150) void this.loadMoreHistory();
  }
  async loadMoreHistory() {
    const d = this.detail();
    if (!d || this.historyLoading() || this.saving() || d.history.length >= d.total) return;
    const n = this.detailSerial;
    this.historyLoading.set(true);
    try {
      const page = this.historyPage + 1;
      const r = await this.auth.request(
        '/api/v1/cold-calls/' + d.item.id + '/history?page=' + page,
      );
      // Ignore a page that arrives after the panel moved on or was refreshed.
      if (n !== this.detailSerial || this.detail() !== d) return;
      // Newer activity can shift entries between pages.
      const seen = new Set(d.history.map((a: any) => a.id));
      this.detail.set({
        ...d,
        total: r.total,
        history: [...d.history, ...r.history.filter((a: any) => !seen.has(a.id))],
      });
      this.historyPage = page;
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.historyLoading.set(false);
    }
  }
  search = '';
  status = 'open';
  ownerId = '';
  file: File | null = null;
  readonly importStep = signal<1 | 2 | 3>(1);
  /** Every visible sheet of the uploaded file, which ones to import, and each one's columns. */
  readonly sheets = signal<ImportSheet[]>([]);
  /** The sheet whose columns are shown for mapping. */
  readonly sheetIndex = signal(1);
  /** Most rows one import takes (all chosen sheets together). */
  readonly maxRows = signal(6000);
  readonly sheet = computed(() => this.sheets().find((s) => s.index === this.sheetIndex()));
  readonly columns = computed(() => this.sheet()?.columns ?? []);
  readonly columnSample = computed(() => this.sheet()?.sample ?? []);
  readonly chosenSheets = computed(() => this.sheets().filter((s) => s.on));
  readonly chosenRows = computed(() => this.chosenSheets().reduce((n, s) => n + s.totalRows, 0));
  get nameColumn() {
    return this.sheet()?.nameColumn ?? '';
  }
  set nameColumn(v: string) {
    this.setSheet({ nameColumn: v });
  }
  get phoneColumn() {
    return this.sheet()?.phoneColumn ?? '';
  }
  set phoneColumn(v: string) {
    this.setSheet({ phoneColumn: v });
  }
  /** Optional column with the project the contact asked about. */
  get projectColumn() {
    return this.sheet()?.projectColumn ?? '';
  }
  set projectColumn(v: string) {
    this.setSheet({ projectColumn: v });
  }
  private setSheet(change: Partial<ImportSheet>, index = this.sheetIndex()) {
    this.sheets.update((list) => list.map((s) => (s.index === index ? { ...s, ...change } : s)));
    this.preview.set(null);
  }
  /** Turns a sheet on or off; the mapping shown follows the sheet just turned on. */
  toggleSheet(index: number, on: boolean) {
    this.setSheet({ on }, index);
    if (on) this.sheetIndex.set(index);
    else if (this.sheetIndex() === index) this.sheetIndex.set(this.chosenSheets()[0]?.index ?? index);
  }
  private requestId = '';
  private serial = 0;
  /** Hosted by another page (the pipeline) for its details sidebar only. */
  readonly embedded = inject(EMBEDDED_PANEL, { optional: true }) ?? false;
  /** Embedded: the sidebar closed. */
  readonly closed = output<void>();
  /** Embedded: something was saved (the host refreshes its own list). */
  readonly changed = output<void>();
  constructor() {
    if (this.embedded) return;
    this.destroyRef.onDestroy(() => clearTimeout(this.importPoll));
    void this.load();
    void this.loadOptions().then(() => {
      if (this.options().canImport) void this.refreshImportJobs();
    });
  }
  private pollImportJobs() {
    clearTimeout(this.importPoll);
    if (
      !this.destroyRef.destroyed &&
      this.importJobs().some((job) => job.status === 'queued' || job.status === 'processing')
    ) {
      this.importPoll = setTimeout(() => void this.refreshImportJobs(), 2500);
    }
  }
  async refreshImportJobs() {
    if (this.importPollRunning || this.destroyRef.destroyed) return;
    this.importPollRunning = true;
    const tracked = this.importJobs();
    try {
      const { items }: { items: ImportJob[] } = await this.auth.request(
        '/api/v1/cold-calls/import-jobs',
      );
      if (this.destroyRef.destroyed) return;
      const trackedIds = new Set(tracked.map((job) => job.id));
      const newDuringRequest = this.importJobs().filter((job) => !trackedIds.has(job.id));
      const returnedIds = new Set(items.map((job) => job.id));
      this.importJobs.set([
        ...newDuringRequest.filter((job) => !returnedIds.has(job.id)),
        ...items,
      ]);
      this.importStatusError.set(false);
      const pending = new Set(
        tracked
          .filter((job) => job.status === 'queued' || job.status === 'processing')
          .map((job) => job.id),
      );
      if (items.some((job) => job.status === 'completed' && pending.has(job.id))) {
        this.page.set(1);
        void Promise.all([this.load(), this.loadOptions()]);
      }
    } catch {
      if (!this.destroyRef.destroyed) this.importStatusError.set(true);
    } finally {
      this.importPollRunning = false;
      this.pollImportJobs();
    }
  }
  async load() {
    if (this.embedded) {
      this.changed.emit();
      return;
    }
    const n = ++this.serial;
    this.loading.set(true);
    this.error.set('');
    try {
      const p = new URLSearchParams({
        page: String(this.page()),
        limit: String(this.pageSize),
        status: this.status,
        q: this.search,
        callback: this.callback,
        view: this.view,
        ...(this.outcomeFilter ? { outcome: this.outcomeFilter } : {}),
        ...(this.filterOwner === 'unassigned' || this.filterOwner === 'returned'
          ? { assignment: this.filterOwner }
          : this.filterOwner
            ? { ownerId: this.filterOwner }
            : {}),
        ...(this.sourceFilter ? { source: this.sourceFilter } : {}),
        ...(this.teamFilter ? { teamId: this.teamFilter } : {}),
      });
      const [r] = await Promise.all([
        this.auth.request('/api/v1/cold-calls?' + p),
        this.loadPull(),
      ]);
      if (n === this.serial) {
        this.rows.set(r.items);
        this.summary.set(r.summary ?? {});
        this.selected.set([]);
        this.total.set(r.total);
      }
    } catch (e) {
      if (n === this.serial) this.error.set((e as Error).message);
    } finally {
      if (n === this.serial) this.loading.set(false);
    }
  }
  async openImport() {
    this.uploading.set(true);
    this.resetImport();
    try {
      await this.loadOptions();
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }
  private resetImport() {
    this.importStep.set(1);
    this.preview.set(null);
    this.sheets.set([]);
    this.sheetIndex.set(1);
    this.file = null;
    this.ownerId = '';
    this.source = '';
  }
  backToFile() {
    this.resetImport();
  }
  backToMapping() {
    this.importStep.set(2);
    this.preview.set(null);
  }
  /** Column index guessed from common header names; the user can always override it. */
  private guessColumn(columns: { index: number; label: string | null }[], hints: string[]) {
    const hit = columns.find((c) => c.label && hints.includes(c.label.trim().toLowerCase()));
    return hit ? String(hit.index) : '';
  }
  columnLabel(col: { index: number; label: string | null }) {
    return col.label || this.t('Column ', 'العمود ') + col.index;
  }
  columnHint(index: number) {
    const i = this.columns().findIndex((c) => c.index === index);
    return i >= 0 ? (this.columnSample()[0]?.[i] ?? '') : '';
  }
  nameOptions() {
    return this.columns().filter((c) => String(c.index) !== this.phoneColumn);
  }
  phoneOptions() {
    return this.columns().filter((c) => String(c.index) !== this.nameColumn);
  }
  projectOptions() {
    return this.columns().filter(
      (c) => String(c.index) !== this.nameColumn && String(c.index) !== this.phoneColumn,
    );
  }
  private sheetReady(s: ImportSheet) {
    return !!s.nameColumn && !!s.phoneColumn && s.nameColumn !== s.phoneColumn;
  }
  /** Chosen sheets still missing their name or phone column. */
  unmappedSheets() {
    return this.chosenSheets().filter((s) => !this.sheetReady(s));
  }
  mappingReady() {
    return (
      this.chosenSheets().length > 0 &&
      !this.unmappedSheets().length &&
      this.chosenRows() <= this.maxRows()
    );
  }
  sourceChanged() {
    this.requestId = crypto.randomUUID();
  }
  canContinue() {
    return this.mappingReady() && !!this.source.trim();
  }
  async fileChanged(event: Event) {
    this.file = (event.target as HTMLInputElement).files?.[0] ?? null;
    this.preview.set(null);
    this.sheets.set([]);
    this.requestId = crypto.randomUUID();
    if (!this.file) return;
    this.saving.set(true);
    this.error.set('');
    try {
      const b = new FormData();
      b.append('file', this.file);
      const r = await this.auth.request('/api/v1/cold-calls/columns', b);
      // Older APIs answer with one sheet at the top level.
      const list: any[] = r.sheets ?? [
        { index: 1, name: '', columns: r.columns, sample: r.sample, totalRows: r.totalRows, usable: true },
      ];
      this.maxRows.set(r.maxRows ?? 2000);
      const usable = list.filter((s) => s.usable !== false);
      this.sheets.set(
        list.map((s) => ({
          index: s.index,
          name: s.name,
          columns: s.columns,
          sample: s.sample,
          totalRows: s.totalRows,
          usable: s.usable !== false,
          // With one usable sheet it is chosen; with several the user picks.
          on: usable.length === 1 && s.usable !== false,
          nameColumn: this.guessColumn(s.columns, ['name', 'full name', 'fullname', 'client', 'الاسم', 'اسم', 'العميل']),
          phoneColumn: this.guessColumn(s.columns, [
            'phone',
            'mobile',
            'phone number',
            'mobile number',
            'الهاتف',
            'الموبايل',
            'موبايل',
            'رقم الهاتف',
            'رقم الموبايل',
          ]),
          projectColumn: this.guessColumn(s.columns, [
            'project',
            'project name',
            'compound',
            'المشروع',
            'مشروع',
            'الكمبوند',
          ]),
        })),
      );
      this.sheetIndex.set(usable[0]?.index ?? list[0]?.index ?? 1);
      this.importStep.set(2);
    } catch (e) {
      this.error.set((e as Error).message);
      this.file = null;
    } finally {
      this.saving.set(false);
    }
  }
  confirmMapping() {
    if (!this.canContinue()) return;
    this.importStep.set(3);
  }
  ownerChanged() {
    this.preview.set(null);
    this.requestId = crypto.randomUUID();
  }
  async upload(commit = false) {
    if (this.saving() || !this.file || !this.mappingReady()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      const b = new FormData();
      b.append('file', this.file);
      b.append(
        'sheets',
        JSON.stringify(
          this.chosenSheets().map((s) => ({
            sheet: s.index,
            nameColumn: Number(s.nameColumn),
            phoneColumn: Number(s.phoneColumn),
            ...(s.projectColumn &&
            s.projectColumn !== s.nameColumn &&
            s.projectColumn !== s.phoneColumn
              ? { projectColumn: Number(s.projectColumn) }
              : {}),
          })),
        ),
      );
      if (this.ownerId === 'unassigned') b.append('unassigned', 'true');
      else if (this.ownerId) b.append('ownerId', this.ownerId);
      if (commit) {
        b.append('source', this.source.trim());
        b.append('requestId', (this.requestId ||= crypto.randomUUID()));
      }
      const r = await this.auth.request(
        '/api/v1/cold-calls/' + (commit ? 'import-jobs' : 'preview'),
        b,
      );
      if (commit) {
        this.importJobs.update((jobs) =>
          [r, ...jobs.filter((job) => job.id !== r.id)].slice(0, 10),
        );
        this.preview.set(null);
        this.file = null;
        this.uploading.set(false);
        this.pollImportJobs();
      } else this.preview.set(r);
    } catch (e) {
      this.error.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  async template() {
    this.error.set('');
    try {
      const r = await fetch(this.config.apiUrl + '/api/v1/cold-calls/template', {
        credentials: 'include',
      });
      if (!r.ok) throw Error(this.t('Unable to download template', 'تعذر تحميل القالب'));
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = 'cold-calls-template.xlsx';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      this.error.set((e as Error).message);
    }
  }
  private markPotentialId = '';
  /** The cold call being marked as Potential, with its comment. */
  readonly potentialFor = signal<any | null>(null);
  potentialComment = '';
  readonly potentialError = signal('');
  /** The company asks for a comment when marking Potential. */
  potentialRequired() {
    return !!this.options().settings?.potentialCommentRequired;
  }
  markPotential(row: any) {
    this.potentialComment = '';
    this.potentialError.set('');
    this.markPotentialId = crypto.randomUUID();
    this.potentialFor.set(row);
  }
  closePotential() {
    if (!this.saving()) this.potentialFor.set(null);
  }
  async confirmPotential() {
    const row = this.potentialFor();
    if (!row || this.saving()) return;
    const comment = this.potentialComment.trim();
    if (this.potentialRequired() && comment.length < 5) {
      this.potentialError.set(
        this.t('Write why this contact is potential.', 'اكتب ليه العميل ده محتمل.'),
      );
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.potentialError.set('');
    try {
      await this.auth.request('/api/v1/cold-calls/' + row.id + '/pipeline-status', {
        requestId: this.markPotentialId,
        version: row.version,
        status: 'potential',
        ...(comment ? { comment } : {}),
      });
      this.potentialFor.set(null);
      this.notice.set(
        this.t(
          'Moved onto the pipeline as Potential. It stays a cold call and never becomes a lead.',
          'تم نقله إلى الـPipeline كـ"محتمل". يظل كولد كول ولا يتحول إلى عميل.',
        ),
      );
      // Refresh the open panel so it shows the pipeline banner.
      if (this.detail()?.item.id === row.id)
        this.detail.set(
          await this.auth.request('/api/v1/cold-calls/' + row.id + '/history?page=1'),
        );
      await this.load();
    } catch (e) {
      this.potentialError.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  /** Record a voice note for the cold call being marked as Potential. */
  async startPotentialVoice() {
    const row = this.potentialFor();
    if (!row || this.saving()) return;
    this.potentialError.set('');
    try {
      await this.voice.start();
    } catch {
      this.potentialError.set(
        this.t('Allow microphone access to record.', 'اسمح بالوصول للميكروفون للتسجيل.'),
      );
      return;
    }
    // The recorder overlay handles stop; once stopped we upload.
    const r = await this.voice.stop();
    if (!r) return;
    this.saving.set(true);
    try {
      const b = new FormData();
      b.append('requestId', crypto.randomUUID());
      b.append('version', String(row.version));
      b.append('durationMs', String(Math.min(r.durationMs, 600000)));
      b.append('file', r.blob, r.fileName);
      await this.auth.request('/api/v1/cold-calls/' + row.id + '/voice-notes', b);
      this.notice.set(this.t('Voice note saved.', 'تم حفظ الرسالة الصوتية.'));
      await this.load();
    } catch (e) {
      this.potentialError.set((e as Error).message);
    } finally {
      this.saving.set(false);
    }
  }
  // ---- pull from the Team Leader's queue ----
  /** Whether this person can pull a batch now (and why not). */
  readonly pullState = signal<any | null>(null);
  private pullRequest = crypto.randomUUID();
  async loadPull() {
    try {
      this.pullState.set(await this.auth.request('/api/v1/cold-calls/pull'));
    } catch {
      this.pullState.set(null);
    }
  }
  /** Shown to team members when their company pulls from the leader. */
  showPull() {
    const s = this.pullState();
    return !!s?.enabled && !!s.leader;
  }
  pullHint() {
    const s = this.pullState();
    if (!s) return '';
    if (s.reason === 'finish_batch')
      return this.t(
        `Call the rest of your last batch first: ${s.pending} of ${s.lastBatch} not called yet.`,
        `كلّم باقي السحبة اللي فاتت الأول: ${s.pending} من ${s.lastBatch} لسه ما اتكلموش.`,
      );
    if (s.reason === 'empty')
      return this.t(
        `Nothing is waiting with ${s.leader?.name}.`,
        `مفيش حاجة مستنية عند ${s.leader?.name}.`,
      );
    return this.t(
      `${s.available} waiting with ${s.leader?.name} · you get up to ${s.batchSize} at a time.`,
      `${s.available} مستنية عند ${s.leader?.name} · بتاخد لحد ${s.batchSize} كل مرة.`,
    );
  }
  async pull() {
    if (this.saving() || !this.pullState()?.canPull) return;
    this.saving.set(true);
    this.error.set('');
    try {
      const r = await this.auth.request('/api/v1/cold-calls/pull', {
        requestId: this.pullRequest,
      });
      this.pullRequest = crypto.randomUUID();
      this.notice.set(
        this.t(
          `Pulled ${r.pulled} cold calls from ${r.leader}.`,
          `تم سحب ${r.pulled} مكالمة من ${r.leader}.`,
        ),
      );
      await this.load();
    } catch (e) {
      this.pullRequest = crypto.randomUUID();
      this.error.set((e as Error).message);
      await this.loadPull();
    } finally {
      this.saving.set(false);
    }
  }
  apply() {
    this.page.set(1);
    void this.load();
  }
  next(delta: number) {
    this.page.update((p) => p + delta);
    void this.load();
  }
}
