import { Injectable, signal } from '@angular/core';

/** `files`: ⌘P, files of the project. `all`: ⌘K or Tìm kiếm, conversations first, then files. */
export type QuickOpenMode = 'files' | 'all';

/** Which search box is open, so the sidebar can open the one `QuickOpen` draws. */
@Injectable({ providedIn: 'root' })
export class QuickOpenService {
  /** null: closed. */
  readonly mode = signal<QuickOpenMode | null>(null);

  show(mode: QuickOpenMode): void {
    this.mode.set(mode);
  }

  /** The same shortcut again closes it; the other one switches mode. */
  toggle(mode: QuickOpenMode): void {
    this.mode.set(this.mode() === mode ? null : mode);
  }

  close(): void {
    this.mode.set(null);
  }
}
