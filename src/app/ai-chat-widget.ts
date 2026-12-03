import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CompanyUiState } from './pages/company-shell/company-ui-state';

interface ChatMessage {
  from: 'user' | 'bot';
  text: string;
}

/** Stand-in replies only -- no backend call, no real AI yet. */
const FAKE_REPLIES = [
  {
    en: "Thanks, I've noted that. (Demo assistant -- no real answers yet.)",
    ar: 'تم تسجيل ملاحظتك. (مساعد تجريبي — بدون ردود ذكية حقيقية حاليًا.)',
  },
  {
    en: "I can't actually help with that yet, but this is what the chat will look like.",
    ar: 'لا يمكنني المساعدة في هذا فعليًا حتى الآن، لكن هذا شكل المحادثة القادمة.',
  },
  {
    en: 'Real AI answers are coming soon for this workspace.',
    ar: 'الردود الذكية الحقيقية قادمة قريبًا لمساحة عملك.',
  },
];

@Component({
  selector: 'app-ai-chat-widget',
  imports: [FormsModule],
  templateUrl: './ai-chat-widget.html',
  styleUrl: './ai-chat-widget.scss',
})
export class AiChatWidget {
  private readonly ui = inject(CompanyUiState);
  readonly lang = this.ui.lang;
  t(en: string, ar: string) {
    return this.lang() === 'ar' ? ar : en;
  }
  readonly open = signal(false);
  readonly thinking = signal(false);
  readonly messages = signal<ChatMessage[]>([]);
  draft = '';
  toggle() {
    this.open.update((v) => !v);
    if (this.open() && !this.messages().length)
      this.messages.set([
        {
          from: 'bot',
          text: this.t(
            "Hi! I'm your AI assistant for this workspace. (Demo only -- no real AI yet.)",
            'أهلًا! أنا مساعدك الذكي لمساحة العمل هذه. (تجريبي فقط — بدون ذكاء اصطناعي حقيقي حاليًا.)',
          ),
        },
      ]);
  }
  send() {
    const text = this.draft.trim();
    if (!text || this.thinking()) return;
    this.messages.update((m) => [...m, { from: 'user', text }]);
    this.draft = '';
    this.thinking.set(true);
    setTimeout(() => {
      const reply = FAKE_REPLIES[Math.floor(Math.random() * FAKE_REPLIES.length)];
      this.messages.update((m) => [...m, { from: 'bot', text: this.t(reply.en, reply.ar) }]);
      this.thinking.set(false);
    }, 600);
  }
}
