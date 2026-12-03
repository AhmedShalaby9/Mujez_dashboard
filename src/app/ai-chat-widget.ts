import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CompanyUiState } from './pages/company-shell/company-ui-state';
import { SalesApi } from './sales-api.service';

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
}

@Component({
  selector: 'app-ai-chat-widget',
  imports: [FormsModule],
  templateUrl: './ai-chat-widget.html',
  styleUrl: './ai-chat-widget.scss',
})
export class AiChatWidget {
  private readonly ui = inject(CompanyUiState);
  private readonly api = inject(SalesApi);
  readonly lang = this.ui.lang;
  t(en: string, ar: string) {
    return this.lang() === 'ar' ? ar : en;
  }
  readonly open = signal(false);
  readonly sending = signal(false);
  readonly error = signal('');
  readonly messages = signal<AiChatMessage[]>([]);
  private conversationId: string | null = null;
  draft = '';
  toggle() {
    this.open.update((v) => !v);
  }
  barWidth(bar: { value: number }, visual: AiChatVisual) {
    const max = Math.max(1, ...(visual.bars ?? []).map((b) => Math.abs(b.value)));
    return (100 * Math.abs(bar.value)) / max;
  }
  async send() {
    const text = this.draft.trim();
    if (!text || this.sending()) return;
    this.draft = '';
    this.error.set('');
    const optimistic: AiChatMessage = {
      id: 'pending-' + crypto.randomUUID(),
      role: 'user',
      content: text,
      visual: null,
    };
    this.messages.update((m) => [...m, optimistic]);
    this.sending.set(true);
    try {
      const body = { requestId: crypto.randomUUID(), message: text };
      const r = this.conversationId
        ? await this.api.write('ai-chat/conversations/' + this.conversationId + '/messages', body)
        : await this.api.write('ai-chat/conversations', body);
      if (!this.conversationId) this.conversationId = r.conversationId;
      this.messages.update((m) => [...m, r.message]);
    } catch (e) {
      this.messages.update((m) => m.filter((x) => x.id !== optimistic.id));
      this.draft = text;
      this.error.set((e as Error).message);
    } finally {
      this.sending.set(false);
    }
  }
}
