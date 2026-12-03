import { Component, input } from '@angular/core';
import { Mascot, MascotPose } from './mascot';

/**
 * A state card (board `States`): Tegi with the face of the state, a title, one sentence and
 * an optional action projected as content. Body size, so the pose reads (docs/06 §7).
 */
@Component({
  selector: 'tg-empty-state',
  imports: [Mascot],
  template: `
    <div class="es" [attr.data-pose]="pose()">
      <span class="es-art"><tg-mascot [pose]="pose()" [size]="96" /></span>
      <b class="es-title">{{ title() }}</b>
      <span class="es-desc">{{ desc() }}</span>
      <ng-content />
    </div>
  `,
})
export class EmptyState {
  readonly pose = input.required<MascotPose>();
  readonly title = input.required<string>();
  readonly desc = input('');
}
