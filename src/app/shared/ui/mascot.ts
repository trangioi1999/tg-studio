import { Component, computed, effect, input, output, SimpleChanges } from '@angular/core';

export type MascotPose = 'idle' | 'thinking' | 'typing' | 'running' | 'waiting' | 'success' | 'error' | 'sleep' | 'wave';

/** Eight horizontal frames per sheet; fps from the mockup's pet/manifest.json. */
export const SPRITES: Record<Exclude<MascotPose, 'wave'>, { frames: 8; fps: number }> = {
  idle: { frames: 8, fps: 5 },
  thinking: { frames: 8, fps: 6 },
  typing: { frames: 8, fps: 10 },
  running: { frames: 8, fps: 12 },
  waiting: { frames: 8, fps: 8 },
  success: { frames: 8, fps: 10 },
  error: { frames: 8, fps: 6 },
  sleep: { frames: 8, fps: 4 },
};

const LABEL: Record<MascotPose, string> = {
  idle: 'Mèo TG đang đứng chờ',
  thinking: 'Mèo TG đang suy nghĩ',
  typing: 'Mèo TG đang gõ code',
  running: 'Mèo TG đang chạy lệnh',
  waiting: 'Mèo TG chờ bạn duyệt',
  success: 'Mèo TG ăn mừng',
  error: 'Mèo TG gặp lỗi',
  sleep: 'Mèo TG đang ngủ',
  wave: 'Mèo TG vẫy tay chào',
};

@Component({
  selector: 'tg-mascot',
  template: `<span class="mascot" [attr.data-pose]="pose()" [attr.data-lead]="lead() ? '' : null"
    [style.width.px]="size()" [style.height.px]="size()" role="img" [attr.aria-label]="label()">
    @for (p of [pose()]; track p) {
      <span class="mascot-strip" [style.background-image]="image()" [style.animation-duration]="duration()"
        (animationiteration)="finishWave()" (animationend)="finishWave()" aria-hidden="true"></span>
    }
  </span>`,
})
export class Mascot {
  readonly pose = input<MascotPose>('idle');
  /** Square viewport in px. */
  readonly size = input(120);
  readonly lead = input(false);
  readonly waved = output<void>();
  private waveDone = false;
  protected readonly label = computed(() => LABEL[this.pose()]);
  private readonly sprite = computed(() => this.pose() === 'wave' ? 'waiting' : this.pose() as Exclude<MascotPose, 'wave'>);
  protected readonly image = computed(() => `url("mascot/sprite/${this.sprite()}.webp")`);
  protected readonly duration = computed(() => `${SPRITES[this.sprite()].frames / SPRITES[this.sprite()].fps}s`);

  constructor() {
    effect((onCleanup) => {
      if (this.pose() !== 'wave') return;
      // Motion can be disabled in CSS, so a transient greeting must also finish without animation events.
      const timer = setTimeout(() => this.finishWave(), 1000 * SPRITES.waiting.frames / SPRITES.waiting.fps);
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
