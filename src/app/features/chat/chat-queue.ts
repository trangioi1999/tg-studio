import { signal } from '@angular/core';
import { DraftAttachment } from '../../services/app/attachments.service';

export interface QueuedPrompt {
  text: string;
  attachments: DraftAttachment[];
}

/** Per-run prompt queue state used by ChatState while a code task is running. */
export class ChatQueue {
  readonly items = signal<Record<string, QueuedPrompt[]>>({});
  readonly sendNowTarget = signal<(QueuedPrompt & { runId: string }) | null>(null);

  forRun(runId: string | undefined): QueuedPrompt[] {
    return runId ? (this.items()[runId] ?? []) : [];
  }

  push(runId: string, item: QueuedPrompt): void {
    this.items.update((m) => ({ ...m, [runId]: [...(m[runId] ?? []), item] }));
  }

  remove(runId: string, index: number): QueuedPrompt | undefined {
    const current = this.items()[runId];
    const item = current?.[index];
    if (!item) return undefined;
    this.items.update((m) => {
      const rest = (m[runId] ?? []).filter((_, i) => i !== index);
      if (rest.length) return { ...m, [runId]: rest };
      const copy = { ...m };
      delete copy[runId];
      return copy;
    });
    return item;
  }

  shift(runId: string): QueuedPrompt | undefined {
    return this.remove(runId, 0);
  }
}
