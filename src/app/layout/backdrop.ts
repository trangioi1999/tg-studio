import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { BackdropService } from '../services/app/backdrop.service';

/**
 * The picked background, behind every pane (`html[data-backdrop]` makes the panes
 * see-through). An animated image is swapped for a still copy of its current frame while
 * paused, so the browser stops decoding it.
 */
@Component({
  selector: 'tg-backdrop',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (bd.visible()) {
      <div class="bd" aria-hidden="true">
        @if (bd.preset(); as preset) {
          <div class="bd-layer bd-preset" [attr.data-preset]="preset"></div>
        } @else if (bd.color(); as color) {
          <div class="bd-layer" [style.background-color]="color"></div>
        } @else if (bd.url(); as url) {
          <img class="bd-layer bd-img" [src]="url" alt="" [style.filter]="filter()" [hidden]="still()" (load)="loaded.set(url)" />
          <canvas #frame class="bd-layer bd-img" [style.filter]="filter()" [hidden]="!still()"></canvas>
        }
        <div class="bd-layer bd-dim" [style.opacity]="bd.dim() / 100"></div>
      </div>
    }
  `,
})
export class Backdrop {
  protected readonly bd = inject(BackdropService);
  private readonly frame = viewChild<ElementRef<HTMLCanvasElement>>('frame');
  /** The URL whose image finished loading, so a frame can be copied from it. */
  protected readonly loaded = signal<string | null>(null);
  protected readonly filter = computed(() => this.bd.blur() ? `blur(${this.bd.blur()}px)` : null);
  protected readonly still = computed(() => !!this.bd.file()?.animated && this.bd.paused() && this.loaded() === this.bd.url());

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    effect(() => {
      if (!this.still()) return;
      const canvas = this.frame()?.nativeElement;
      const source = host.nativeElement.querySelector<HTMLImageElement>('img.bd-img');
      if (!canvas || !source?.naturalWidth) return;
      canvas.width = source.naturalWidth;
      canvas.height = source.naturalHeight;
      canvas.getContext('2d')?.drawImage(source, 0, 0);
    });
  }
}
