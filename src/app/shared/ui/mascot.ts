import { Component, computed, effect, input, output, SimpleChanges } from '@angular/core';
import { I18nKey, t } from '../../i18n/translate';

export type MascotPose = 'idle' | 'thinking' | 'typing' | 'running' | 'waiting' | 'success' | 'love' | 'error' | 'sleep' | 'wave';

/** Tegi's stills in public/mascot/tegi/. The face must match the state (docs/06 §7). */
export const TEGI: Record<MascotPose, string> = {
  idle: 'hero',
  thinking: 'think',
  typing: 'think',
  running: 'think',
  waiting: 'hero',
  success: 'cheer',
  love: 'love',
  error: 'oops',
  sleep: 'sleep',
  wave: 'wave',
};

/** Below this the body is unreadable: show the round head with a status ring instead. */
export const BODY_MIN = 96;
/** How long the one-shot wave hop lasts; matches `mascot-hop` in styles.scss. */
export const WAVE_MS = 900;

const LABEL: Record<MascotPose, I18nKey> = {
  idle: 'shell.mascotIdle',
  thinking: 'shell.mascotThinking',
  typing: 'shell.mascotTyping',
  running: 'shell.mascotRunning',
  waiting: 'shell.mascotWaiting',
  success: 'shell.mascotSuccess',
  love: 'shell.mascotLove',
  error: 'shell.mascotError',
  sleep: 'shell.mascotSleep',
  wave: 'shell.mascotWave',
};

/** Tegi, the app's mascot. Motion is CSS on the still image and stops with the motion setting. */
@Component({
  selector: 'tg-mascot',
  template: `<span class="mascot" [attr.data-pose]="pose()" [attr.data-form]="head() ? 'head' : 'body'" [attr.data-lead]="lead() ? '' : null"
    [style.width.px]="size()" [style.height.px]="size()" role="img" [attr.aria-label]="label()">
    <img class="mascot-img" [src]="src()" alt="" draggable="false" aria-hidden="true"
      (animationiteration)="finishWave()" (animationend)="finishWave()" />
  </span>`,
})
export class Mascot {
  readonly pose = input<MascotPose>('idle');
  /** Square viewport in px. */
  readonly size = input(120);
  /** The one Tegi on screen allowed to move when motion is set to light. */
  readonly lead = input(false);
  readonly waved = output<void>();
  private waveDone = false;
  protected readonly label = computed(() => t(LABEL[this.pose()]));
  protected readonly head = computed(() => this.size() < BODY_MIN);
  protected readonly src = computed(() => `mascot/tegi/${this.head() ? 'head' : TEGI[this.pose()]}.webp`);

  constructor() {
    effect((onCleanup) => {
      if (this.pose() !== 'wave') return;
      // Motion can be disabled in CSS, so a transient greeting must also finish without animation events.
      const timer = setTimeout(() => this.finishWave(), WAVE_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  ngOnChanges(changes: SimpleChanges) {
    if (changes['pose']) this.waveDone = false;
  }

  protected finishWave() {
    if (this.pose() !== 'wave' || this.waveDone) return;
    this.waveDone = true;
    this.waved.emit();
  }
}
