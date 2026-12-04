import { Injectable, effect, signal } from '@angular/core';
import { AgentId, Place } from '../../core/protocol';

export type DefaultPerm = 'read' | 'ask' | 'auto';
export interface ChatDefaults { perm: DefaultPerm; place: Place; warm: boolean }

/** What one project overrides (board `ProjectSettings` › Defaults for this project); null keeps the global one. */
export interface ProjectDefaults { agent: AgentId | null; place: Place | null; base: string | null }
const NO_OVERRIDE: ProjectDefaults = { agent: null, place: null, base: null };

export const CHAT_DEFAULTS_KEY = 'tg.chatDefaults';
export const PROJECT_DEFAULTS_KEY = 'tg.projectDefaults';

function readProjects(): Record<string, ProjectDefaults> {
  try {
    const raw = JSON.parse(localStorage.getItem(PROJECT_DEFAULTS_KEY) ?? '{}') as Record<string, Partial<ProjectDefaults>>;
    if (!raw || typeof raw !== 'object') return {};
    return Object.fromEntries(Object.entries(raw).map(([root, d]) => [root, {
      agent: typeof d?.agent === 'string' ? d.agent : null,
      place: d?.place === 'draft' || d?.place === 'direct' ? d.place : null,
      base: typeof d?.base === 'string' ? d.base : null,
    }]));
  } catch {
    return {};
  }
}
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
  readonly projects = signal<Record<string, ProjectDefaults>>(readProjects());

  constructor() {
    effect(() => {
      const v = this.value();
      try { localStorage.setItem(CHAT_DEFAULTS_KEY, JSON.stringify(v)); } catch { /* Kept for this session only. */ }
    });
    effect(() => {
      const v = this.projects();
      try { localStorage.setItem(PROJECT_DEFAULTS_KEY, JSON.stringify(v)); } catch { /* Kept for this session only. */ }
    });
  }

  forProject(root: string): ProjectDefaults {
    return this.projects()[root] ?? NO_OVERRIDE;
  }

  patchProject(root: string, p: Partial<ProjectDefaults>): void {
    this.projects.update((all) => ({ ...all, [root]: { ...this.forProject(root), ...p } }));
  }

  patch(p: Partial<ChatDefaults>): void {
    this.value.update((v) => ({ ...v, ...p }));
  }
}
