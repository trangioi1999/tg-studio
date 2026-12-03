import { Injectable, signal } from '@angular/core';

/** One line of the box in a confirmation: what goes, and what it is worth or becomes. */
export interface ConfirmItem {
  name: string;
  value: string;
  /** `gone` shows the value in the danger colour, `diff` in the added colour. */
  tone?: 'gone' | 'diff';
}

/** A destructive action waiting for the user's OK (board `ConfirmDelete`). */
export interface ConfirmSpec {
  icon: 'trash' | 'undo';
  title: string;
  desc: string;
  items: ConfirmItem[];
  note: string;
  cta: string;
  /** Runs on the danger button; a throw keeps the dialog open with the error. */
  run: () => Promise<void>;
}

@Injectable({ providedIn: 'root' })
export class ConfirmService {
  readonly current = signal<ConfirmSpec | null>(null);
  private from: HTMLElement | null = null;

  /** Opens the dialog; `from` (the button that asked) gets the focus back when it closes. */
  ask(spec: ConfirmSpec, from?: HTMLElement | null): void {
    this.from = from ?? (typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null));
    this.current.set(spec);
  }

  close(): void {
    this.current.set(null);
    const from = this.from;
    this.from = null;
    if (from?.isConnected) from.focus?.();
  }
}
