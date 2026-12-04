import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { errorText } from '../../shared/utils/errors';
import { copyText } from '../../shared/utils/clipboard';
import { t } from '../../i18n/translate';

/** An image of the project (`root`) or of a run's draft (`runId`), shown instead of Monaco. */
@Component({
  selector: 'tg-image-viewer',
  template: `
    <div class="editor-main">
      <div class="editor-bar">
        <nav class="crumbs mono ellipsis" [attr.aria-label]="t('code.ed.path')">
          @for (part of crumbs(); track $index; let last = $last) {
            <span [class.crumb-last]="last">{{ part }}</span>
            @if (!last) { <span class="dim">›</span> }
          }
        </nav>
        <span class="spacer"></span>
        @if (url()) {
          <button class="btn ghost sm" [attr.aria-pressed]="actual()" (click)="actual.set(!actual())">{{ actual() ? t('code.img.fit') : t('code.img.actual') }}</button>
        }
        <button class="btn ghost sm" [title]="t('code.ed.copyPathTitle')" (click)="copyPath()">{{ copied() ? t('common.copied') : t('code.ed.copyPath') }}</button>
      </div>
      @if (error()) {
        <p class="error-text pad" role="alert">{{ error() }}</p>
      } @else {
        <div class="iv-stage" [class.iv-actual]="actual()">
          @if (url(); as src) {
            <img class="iv-img" [src]="src" [alt]="path()" (load)="measure($event)" (click)="actual.set(!actual())" />
          } @else {
            <p class="dim">{{ t('code.img.loading') }}</p>
          }
        </div>
      }
      <div class="editor-status">
        @if (size(); as s) { <span class="mono">{{ t('code.img.size', s) }}</span> }
      </div>
    </div>
  `,
})
export class ImageViewer {
  protected readonly t = t;
  private readonly backend = inject(AgentBackend);
  /** The opened project's root, for a source file. */
  readonly root = input<string | null>(null);
  /** The run whose draft holds the file. */
  readonly runId = input<string | null>(null);
  readonly path = input.required<string>();

  protected readonly crumbs = computed(() => this.path().split('/'));
  protected readonly url = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly size = signal<{ w: number; h: number } | null>(null);
  protected readonly actual = signal(false);
  protected readonly copied = signal(false);
  private ticket = 0;

  constructor() {
    effect(() => {
      const [root, runId, path] = [this.root(), this.runId(), this.path()];
      untracked(() => void this.load(root, runId, path));
    });
  }

  private async load(root: string | null, runId: string | null, path: string): Promise<void> {
    const ticket = ++this.ticket;
    this.url.set(null);
    this.size.set(null);
    this.error.set(null);
    try {
      const url = runId ? await this.backend.readImage(runId, path) : await this.backend.readProjectImage(root ?? '', path);
      if (ticket === this.ticket) this.url.set(url);
    } catch (e) {
      if (ticket === this.ticket) this.error.set(errorText(e));
    }
  }

  protected measure(event: Event): void {
    const img = event.target as HTMLImageElement;
    this.size.set({ w: img.naturalWidth, h: img.naturalHeight });
  }

  protected copyPath(): void {
    void copyText(this.path()).then((ok) => {
      if (!ok) return;
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1200);
    });
  }
}
