import { Injectable, effect, signal } from '@angular/core';
import { Place } from '../../core/protocol';

export type DefaultPerm = 'read' | 'ask' | 'auto';
export interface ChatDefaults { perm: DefaultPerm; place: Place; warm: boolean }

export const CHAT_DEFAULTS_KEY = 'tg.chatDefaults';
const FALLBACK: ChatDefaults = { perm: 'ask', place: 'direct', warm: true };

function read(): ChatDefaults {
  try {
    const raw = JSON.parse(localStorage.getItem(CHAT_DEFAULTS_KEY) ?? 'null') as Partial<ChatDefaults> | null;
    if (!raw || typeof raw !== 'object') return FALLBACK;
    return {
      perm: raw.perm === 'read' || raw.perm === 'auto' ? raw.perm : 'ask',
      place: raw.place === 'draft' ? 'draft' : 'direct',
      warm: raw.warm !== false,
    };
  } catch {
    return FALLBACK;
  }
}

/**
 * Defaults of a new conversation (Cài đặt › Agent, board `Settings`): permission, where the
 * agent works, and whether to open a session while the user types. Per-device preference.
 */
@Injectable({ providedIn: 'root' })
export class ChatDefaultsService {
  readonly value = signal<ChatDefaults>(read());

  constructor() {
    effect(() => {
      const v = this.value();
      try { localStorage.setItem(CHAT_DEFAULTS_KEY, JSON.stringify(v)); } catch { /* Kept for this session only. */ }
    });
  }

  patch(p: Partial<ChatDefaults>): void {
    this.value.update((v) => ({ ...v, ...p }));
  }
}
