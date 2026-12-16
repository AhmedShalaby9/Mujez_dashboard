import { Component, computed, inject, OnDestroy, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiError, AuthService } from '../../../auth.service';
import { CompanyUiState } from '../company-ui-state';
import { AiAction, type AiChatAction } from './ai-action';

export interface AiChatVisual {
  type: 'table' | 'bar';
  title: string;
  columns?: string[];
  rows?: string[][];
  bars?: { label: string; value: number }[];
  unit?: string;
}
export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  visual: AiChatVisual | null;
  areas?: string[];
  action?: AiChatAction | null;
  createdAt?: string;
  pending?: boolean;
}
export interface AiChatSummary {
  id: string;
  title: string | null;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  firstQuestion: string | null;
  questionCount: number;
  areas: string[];
}
interface AiChatDetail {
  id: string;
  title: string | null;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
  messages: AiChatMessage[];
}
/** A rendered piece of an answer: a paragraph or a bullet list. */
export type AnswerPart = { kind: 'p'; text: string } | { kind: 'list'; items: string[] };

const AREA_LABELS: Record<string, [string, string]> = {
  leads: ['Leads', 'العملاء'],
  sales: ['Sales', 'المبيعات'],
  cold_calls: ['Cold calls', 'كولد كولز'],
  team: ['Team', 'الفريق'],
};
const SUGGESTIONS: [string, string, string][] = [
  ['Who sold the most this month?', 'مين باع أكتر الشهر ده؟', 'M23 6l-9.5 9.5-5-5L1 18M17 6h6v6'],
  [
    'Who on my team needs coaching?',
    'مين في الفريق محتاج تدريب؟',
    'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  ],
  [
    'How many cold calls did each agent make today?',
    'كل موظف عمل كام مكالمة النهاردة؟',
    'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z',
  ],
  [
    'What was our last sold deal?',
    'إيه آخر صفقة اتباعت؟',
    'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  ],
  [
    'Rank the sales teams for the last 90 days',
    'رتّب فرق المبيعات في آخر 90 يوم',
    'M5 20V11M12 20V5M19 20v-6',
  ],
  [
    'Add a new lead and assign it to an agent',
    'ضيف عميل جديد وعيّنه لموظف',
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M19 8v6M22 11h-6',
  ],
];
const DAY = 864e5;
/** Days between a timestamp and today, by calendar day in the viewer's zone. */
export function daysAgo(iso: string, now = new Date()) {
  const d = new Date(iso);
  const a = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((b - a) / DAY);
}
/** Light markdown → paragraphs and bullet lists (the model sometimes adds
 * **bold** or # headings; they are shown as plain text). */
export function answerParts(content: string): AnswerPart[] {
  const parts: AnswerPart[] = [];
  let list: { kind: 'list'; items: string[] } | null = null;
  for (const raw of content.split('\n')) {
    const line = raw.trim();
    if (!line) {
      list = null;
      continue;
    }
    const clean = (s: string) => s.replace(/\*\*|__/g, '').replace(/^#+\s*/, '');
    const bullet = /^([-•*]|\d+[.)])\s+/.exec(line);
    if (bullet) {
      if (!list) {
        list = { kind: 'list', items: [] };
        parts.push(list);
      }
      list.items.push(clean(line.slice(bullet[0].length)));
    } else {
      list = null;
      const last = parts[parts.length - 1];
      if (last?.kind === 'p' && !raw.startsWith('#')) last.text += ' ' + clean(line);
      else parts.push({ kind: 'p', text: clean(line) });
    }
  }
  return parts;
}

@Component({
  selector: 'app-ai-chat',
  imports: [FormsModule, AiAction],
  templateUrl: './ai-chat.html',
  styleUrl: './ai-chat.scss',
})
export class AiChat implements OnDestroy {
  private readonly auth = inject(AuthService);
  private readonly ui = inject(CompanyUiState);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly lang = this.ui.lang;
  readonly dir = this.ui.dir;
  t(en: string, ar: string) {
    return this.lang() === 'ar' ? ar : en;
  }
  readonly suggestions = SUGGESTIONS;

  // ---- state ----
  readonly chats = signal<AiChatSummary[]>([]);
  readonly loadingList = signal(true);
  readonly current = signal<AiChatDetail | null>(null);
  readonly loadingChat = signal(false);
  readonly view = signal<'chat' | 'history'>('chat');
  readonly sending = signal(false);
  readonly recording = signal(false);
  readonly transcribing = signal(false);
  readonly step = signal(0);
  readonly error = signal('');
  readonly usage = signal<{ daily: number; dailyLimit: number } | null>(null);
  readonly toast = signal('');
  readonly menuOpen = signal(false);
  readonly renaming = signal(false);
  readonly confirmDelete = signal(false);
  draft = '';
  renameValue = '';
  q = '';
  readonly qSig = signal('');
  // history page
  hq = '';
  readonly hqSig = signal('');
  readonly period = signal<'all' | '7' | '30' | 'older'>('all');
  readonly pinnedOnly = signal(false);
  readonly selected = signal<Record<string, boolean>>({});
  readonly confirmBulk = signal(false);

  private sub: Subscription;
  private stepTimer?: ReturnType<typeof setInterval>;
  private toastTimer?: ReturnType<typeof setTimeout>;
  private recorder?: MediaRecorder;
  private recordingStream?: MediaStream;
  private recordingChunks: Blob[] = [];

  constructor() {
    void this.loadList();
    void this.loadUsage();
    this.sub = this.route.queryParamMap.subscribe((m) => {
      const id = m.get('c');
      this.view.set(m.get('view') === 'history' ? 'history' : 'chat');
      this.menuOpen.set(false);
      this.renaming.set(false);
      this.confirmDelete.set(false);
      this.error.set('');
      // ?q= (e.g. from Reports · Ask Mujez AI) fills the box; the user sends it.
      const asked = m.get('q');
      if (asked && !id) this.draft = asked.slice(0, 2000);
      if (this.view() === 'chat') {
        if (id) {
          if (this.current()?.id !== id) void this.openChat(id);
        } else if (!this.sending()) this.current.set(null);
      }
    });
  }
  ngOnDestroy() {
    this.sub.unsubscribe();
    clearInterval(this.stepTimer);
    clearTimeout(this.toastTimer);
    this.recordingStream?.getTracks().forEach((track) => track.stop());
  }

  // ---- derived ----
  readonly firstName = computed(() => (this.auth.user()?.name ?? '').split(' ')[0]);
  readonly companyName = computed(() => {
    const n = this.auth.user()?.company?.name;
    return n ? (this.lang() === 'ar' ? n.ar || n.en : n.en) : '';
  });
  readonly roleLabel = computed(() =>
    this.auth.user()?.role === 'company_owner'
      ? this.t('Owner', 'المالك')
      : this.t('Company admin', 'مدير الشركة'),
  );
  readonly groups = computed(() => {
    const q = this.qSig().trim().toLowerCase();
    const list = this.chats().filter((c) => !q || this.matches(c, q));
    const G: [string, string, string][] = [
      ['pin', 'Pinned', 'المثبتة'],
      ['today', 'Today', 'اليوم'],
      ['yest', 'Yesterday', 'أمس'],
      ['week', 'Previous 7 days', 'آخر 7 أيام'],
      ['month', 'Previous 30 days', 'آخر 30 يومًا'],
      ['old', 'Older', 'أقدم'],
    ];
    const bucket = (c: AiChatSummary) => {
      if (c.pinned) return 'pin';
      const n = daysAgo(c.updatedAt);
      return n <= 0 ? 'today' : n === 1 ? 'yest' : n <= 7 ? 'week' : n <= 30 ? 'month' : 'old';
    };
    return G.map(([key, en, ar]) => ({
      key,
      label: this.t(en, ar),
      items: list.filter((c) => bucket(c) === key).slice(0, key === 'old' ? 5 : 50),
    })).filter((g) => g.items.length);
  });
  readonly historyRows = computed(() => {
    const q = this.hqSig().trim().toLowerCase();
    const p = this.period();
    return this.chats().filter((c) => {
      const n = daysAgo(c.updatedAt);
      const inPeriod = p === 'all' || (p === '7' ? n <= 7 : p === '30' ? n <= 30 : n > 30);
      return inPeriod && (!this.pinnedOnly() || c.pinned) && (!q || this.matches(c, q));
    });
  });
  readonly selectedIds = computed(() =>
    this.historyRows()
      .filter((c) => this.selected()[c.id])
      .map((c) => c.id),
  );
  readonly age = computed(() => {
    const c = this.current();
    return c ? daysAgo(c.updatedAt) : 0;
  });
  readonly lastAssistantId = computed(() => {
    const m = this.current()?.messages ?? [];
    for (let i = m.length - 1; i >= 0; i--) if (m[i].role === 'assistant') return m[i].id;
    return null;
  });
  readonly steps = computed(() => [
    this.t('Reading your CRM data…', 'جارٍ قراءة بيانات الشركة…'),
    this.t('Checking the numbers…', 'جارٍ مراجعة الأرقام…'),
    this.t('Writing the answer…', 'جارٍ كتابة الإجابة…'),
  ]);

  private matches(c: AiChatSummary, q: string) {
    return [c.title ?? '', c.firstQuestion ?? ''].join(' ').toLowerCase().includes(q);
  }
  titleOf(c: { title: string | null; firstQuestion?: string | null }) {
    return c.title || c.firstQuestion || this.t('New chat', 'محادثة جديدة');
  }
  areaLabel(a: string) {
    const l = AREA_LABELS[a];
    return l ? this.t(l[0], l[1]) : a;
  }
  parts(m: AiChatMessage) {
    return answerParts(m.content);
  }
  private locale() {
    return this.lang() === 'ar' ? 'ar-EG' : 'en-GB';
  }
  formatDate(iso: string, withYear = false) {
    return new Date(iso).toLocaleDateString(this.locale(), {
      day: 'numeric',
      month: 'short',
      ...(withYear ? { year: 'numeric' } : {}),
    });
  }
  formatTime(iso?: string) {
    return iso
      ? new Date(iso).toLocaleTimeString(this.locale(), { hour: '2-digit', minute: '2-digit' })
      : '';
  }
  when(c: AiChatSummary) {
    const n = daysAgo(c.updatedAt);
    return n <= 0
      ? this.formatTime(c.updatedAt)
      : n === 1
        ? this.t('Yesterday', 'أمس')
        : this.formatDate(c.updatedAt);
  }
  ago(iso: string) {
    const n = daysAgo(iso);
    return n <= 0
      ? this.t('Today', 'اليوم')
      : n === 1
        ? this.t('Yesterday', 'أمس')
        : this.t(`${n} days ago`, `منذ ${n} يوم`);
  }
  isOld(iso: string) {
    return daysAgo(iso) > 7;
  }
  separator() {
    const c = this.current();
    if (!c) return '';
    const n = this.age();
    return n <= 0
      ? this.t('Today', 'اليوم')
      : n === 1
        ? this.t('Yesterday', 'أمس')
        : this.formatDate(c.createdAt, true);
  }
  questionCount(n: number) {
    return this.t(`${n} question${n === 1 ? '' : 's'}`, `${n} سؤال`);
  }
  barWidth(bar: { value: number }, v: AiChatVisual) {
    const max = Math.max(1, ...(v.bars ?? []).map((b) => Math.abs(b.value)));
    return (100 * Math.abs(bar.value)) / max;
  }

  // ---- loading ----
  async loadList() {
    try {
      this.chats.set(await this.auth.request('/api/v1/ai-chat/conversations'));
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.loadingList.set(false);
    }
  }
  async loadUsage() {
    try {
      this.usage.set(await this.auth.request('/api/v1/ai-chat/usage'));
    } catch {
      this.usage.set(null);
    }
  }
  async openChat(id: string) {
    this.loadingChat.set(true);
    try {
      this.current.set(await this.auth.request('/api/v1/ai-chat/conversations/' + id));
    } catch (e) {
      this.current.set(null);
      this.error.set(this.message(e));
    } finally {
      this.loadingChat.set(false);
    }
  }

  // ---- navigation ----
  go(params: { c?: string; view?: 'history' }) {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { c: params.c ?? null, view: params.view ?? null },
    });
  }
  newChat() {
    this.draft = '';
    this.current.set(null);
    this.go({});
  }

  // ---- sending ----
  private message(e: unknown) {
    if (e instanceof ApiError) {
      const code = e.details['code'];
      if (code === 'ai_not_configured')
        return this.t(
          'Mujez AI is not set up yet. Ask your platform admin to configure it.',
          'موجز AI لم يتم إعداده بعد. اطلب من مسؤول المنصة تفعيله.',
        );
      if (code === 'ai_usage_limit')
        return this.t(
          'You reached the AI question limit. Try again later.',
          'وصلت للحد الأقصى من الأسئلة. حاول مرة أخرى لاحقًا.',
        );
      if (e.status >= 500)
        return this.t(
          'Mujez AI is not available right now. Try again in a minute.',
          'موجز AI غير متاح الآن. حاول مرة أخرى بعد دقيقة.',
        );
    }
    return (e as Error)?.message || this.t('Something went wrong.', 'حدث خطأ.');
  }
  keyDown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void this.send();
    }
  }
  async toggleRecording() {
    if (this.transcribing()) return;
    if (this.recording()) {
      this.recorder?.stop();
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      this.error.set(this.t('Voice recording is not supported by this browser.', 'تسجيل الصوت غير مدعوم في هذا المتصفح.'));
      return;
    }
    try {
      this.recordingStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      this.recordingChunks = [];
      this.recorder = new MediaRecorder(this.recordingStream, preferred ? { mimeType: preferred } : undefined);
      this.recorder.ondataavailable = (e) => {
        if (e.data.size) this.recordingChunks.push(e.data);
      };
      this.recorder.onstop = () => void this.transcribeRecording();
      this.recorder.start();
      this.recording.set(true);
      this.error.set('');
    } catch {
      this.recordingStream?.getTracks().forEach((track) => track.stop());
      this.recordingStream = undefined;
      this.error.set(this.t('Microphone access was denied.', 'تم رفض الوصول إلى الميكروفون.'));
    }
  }
  private async transcribeRecording() {
    this.recording.set(false);
    this.recordingStream?.getTracks().forEach((track) => track.stop());
    this.recordingStream = undefined;
    const recorder = this.recorder;
    this.recorder = undefined;
    const blob = new Blob(this.recordingChunks, { type: recorder?.mimeType || 'audio/webm' });
    this.recordingChunks = [];
    if (!blob.size) return;
    this.transcribing.set(true);
    try {
      const audioBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
      const result = await this.auth.request('/api/v1/ai-chat/transcribe', {
        mimeType: blob.type || 'audio/webm',
        audioBase64,
      });
      this.draft = `${this.draft.trim()}${this.draft.trim() ? ' ' : ''}${result.text}`;
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.transcribing.set(false);
    }
  }
  async send(raw?: string, intoCurrent = true) {
    const text = (raw ?? this.draft).trim();
    if (!text || this.sending()) return;
    this.error.set('');
    const conv = intoCurrent ? this.current() : null;
    const pending: AiChatMessage = {
      id: 'pending-' + crypto.randomUUID(),
      role: 'user',
      content: text,
      visual: null,
      createdAt: new Date().toISOString(),
      pending: true,
    };
    this.current.set({
      id: conv?.id ?? '',
      title: conv?.title ?? text.slice(0, 80),
      pinned: conv?.pinned ?? false,
      createdAt: conv?.createdAt ?? pending.createdAt!,
      updatedAt: pending.createdAt!,
      messages: [...(conv?.messages ?? []), pending],
    });
    if (raw === undefined) this.draft = '';
    this.sending.set(true);
    this.step.set(0);
    this.stepTimer = setInterval(() => this.step.update((s) => Math.min(2, s + 1)), 2500);
    try {
      const body = { requestId: crypto.randomUUID(), message: text };
      const r = conv?.id
        ? await this.auth.request(`/api/v1/ai-chat/conversations/${conv.id}/messages`, body)
        : await this.auth.request('/api/v1/ai-chat/conversations', body);
      const id = conv?.id || r.conversationId;
      this.current.update((c) =>
        c
          ? {
              ...c,
              id,
              messages: [
                ...c.messages.map((m) => (m.id === pending.id ? { ...m, pending: false } : m)),
                r.message,
              ],
            }
          : c,
      );
      if (!conv?.id) this.go({ c: id });
      void this.loadList();
      void this.loadUsage();
    } catch (e) {
      this.current.update((c) =>
        c ? { ...c, messages: c.messages.filter((m) => m.id !== pending.id) } : c,
      );
      if (!this.current()?.messages.length) this.current.set(conv);
      if (raw === undefined) this.draft = text;
      this.error.set(this.message(e));
    } finally {
      clearInterval(this.stepTimer);
      this.sending.set(false);
    }
  }
  /** Keeps an answer's action card in sync after it was saved or dismissed. */
  actionChanged(messageId: string, action: AiChatAction) {
    this.current.update((c) =>
      c
        ? { ...c, messages: c.messages.map((m) => (m.id === messageId ? { ...m, action } : m)) }
        : c,
    );
    if (action.status === 'done') this.flash(this.t('Saved in the CRM', 'تم الحفظ في النظام'));
  }
  /** Regenerate: ask the question behind the last answer again. */
  regenerate() {
    const msgs = this.current()?.messages ?? [];
    const lastQ = [...msgs].reverse().find((m) => m.role === 'user');
    if (lastQ) void this.send(lastQ.content);
  }
  /** Old chat: ask its first question again in a new chat, with today's data. */
  askAgain() {
    const first = this.current()?.messages.find((m) => m.role === 'user');
    if (!first) return;
    this.current.set(null);
    void this.send(first.content, false);
  }

  // ---- chat actions ----
  private flash(m: string) {
    clearTimeout(this.toastTimer);
    this.toast.set(m);
    this.toastTimer = setTimeout(() => this.toast.set(''), 2400);
  }
  async copy(m: AiChatMessage) {
    try {
      await navigator.clipboard.writeText(m.content);
      this.flash(this.t('Answer copied', 'تم نسخ الإجابة'));
    } catch {
      this.flash(this.t('Could not copy', 'تعذر النسخ'));
    }
  }
  private async patch(id: string, body: { title?: string; pinned?: boolean }) {
    const r = await this.auth.request('/api/v1/ai-chat/conversations/' + id, body);
    this.chats.update((l) => l.map((c) => (c.id === id ? { ...c, ...r } : c)));
    this.current.update((c) => (c && c.id === id ? { ...c, ...r } : c));
  }
  async togglePin(id: string, pinned: boolean) {
    this.menuOpen.set(false);
    try {
      await this.patch(id, { pinned: !pinned });
    } catch (e) {
      this.flash(this.message(e));
    }
  }
  startRename() {
    this.renameValue = this.current()?.title ?? '';
    this.renaming.set(true);
    this.menuOpen.set(false);
  }
  async saveRename() {
    const c = this.current();
    const title = this.renameValue.trim();
    this.renaming.set(false);
    if (!c?.id || !title || title === c.title) return;
    try {
      await this.patch(c.id, { title });
    } catch (e) {
      this.flash(this.message(e));
    }
  }
  renameKey(e: KeyboardEvent) {
    if (e.key === 'Enter') void this.saveRename();
    if (e.key === 'Escape') this.renaming.set(false);
  }
  private async remove(ids: string[]) {
    await this.auth.request('/api/v1/ai-chat/conversations/delete', { ids });
    this.chats.update((l) => l.filter((c) => !ids.includes(c.id)));
    this.selected.set({});
    if (this.current() && ids.includes(this.current()!.id)) this.newChat();
  }
  async deleteCurrent() {
    const c = this.current();
    this.menuOpen.set(false);
    this.confirmDelete.set(false);
    if (!c?.id) return;
    try {
      await this.remove([c.id]);
      this.flash(this.t('Chat deleted', 'تم حذف المحادثة'));
    } catch (e) {
      this.flash(this.message(e));
    }
  }
  async deleteSelected() {
    const ids = this.selectedIds();
    this.confirmBulk.set(false);
    if (!ids.length) return;
    try {
      await this.remove(ids);
      this.flash(this.t(`${ids.length} chats deleted`, `تم حذف ${ids.length} محادثة`));
    } catch (e) {
      this.flash(this.message(e));
    }
  }
  toggleSelect(id: string) {
    this.selected.update((s) => ({ ...s, [id]: !s[id] }));
  }

  // ---- export (Markdown file, built in the browser) ----
  private markdown(c: AiChatDetail) {
    const lines = [
      `# ${this.titleOf(c)}`,
      '',
      `${this.formatDate(c.createdAt, true)} · ${this.companyName()}`,
      '',
    ];
    for (const m of c.messages) {
      lines.push(
        m.role === 'user'
          ? `**${this.t('You', 'أنت')}:** ${m.content}`
          : `**Mujez AI:**\n\n${m.content}`,
      );
      if (m.action?.status === 'done' && m.action.resultLabel)
        lines.push('', `✓ ${m.action.resultLabel}`);
      if (m.visual?.type === 'table' && m.visual.columns && m.visual.rows) {
        lines.push(
          '',
          `| ${m.visual.columns.join(' | ')} |`,
          `| ${m.visual.columns.map(() => '---').join(' | ')} |`,
          ...m.visual.rows.map((r) => `| ${r.join(' | ')} |`),
        );
      }
      if (m.visual?.type === 'bar' && m.visual.bars) {
        lines.push(
          '',
          ...m.visual.bars.map(
            (b) => `- ${b.label}: ${b.value}${m.visual!.unit ? ' ' + m.visual!.unit : ''}`,
          ),
        );
      }
      lines.push('');
    }
    return lines.join('\n');
  }
  private download(name: string, text: string) {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  exportCurrent() {
    const c = this.current();
    this.menuOpen.set(false);
    if (!c?.id) return;
    this.download(`mujez-ai-chat-${c.createdAt.slice(0, 10)}.md`, this.markdown(c));
    this.flash(this.t('Chat exported', 'تم تصدير المحادثة'));
  }
  async exportSelected() {
    const ids = this.selectedIds();
    if (!ids.length) return;
    try {
      const chats: AiChatDetail[] = [];
      for (const id of ids)
        chats.push(await this.auth.request('/api/v1/ai-chat/conversations/' + id));
      this.download(
        `mujez-ai-chats-${new Date().toISOString().slice(0, 10)}.md`,
        chats.map((c) => this.markdown(c)).join('\n---\n\n'),
      );
      this.selected.set({});
      this.flash(this.t(`${ids.length} chats exported`, `تم تصدير ${ids.length} محادثة`));
    } catch (e) {
      this.flash(this.message(e));
    }
  }
}
