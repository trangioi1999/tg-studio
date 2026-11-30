import { Component, input, output } from '@angular/core';
import { EditorStatus } from './monaco';
import { t } from '../../i18n/translate';

/** The line under an editor: cursor, selection, language and word wrap. */
@Component({
  selector: 'tg-editor-status',
  host: { class: 'editor-status' },
  template: `
    @if (status(); as s) {
      <span>{{ t('code.ed.position', { line: s.line, column: s.column }) }}</span>
      @if (s.selected) { <span>{{ t('code.ed.selected', { n: s.selected }) }}</span> }
      <span class="dim">{{ t('code.ed.lines', { n: s.lines }) }}</span>
    }
    <span class="spacer"></span>
    @if (note()) { <span class="dim">{{ note() }}</span> }
    <button class="es-btn" [class.on]="wrap()" [attr.aria-pressed]="wrap()" [title]="t('code.ed.wrapTitle')" (click)="toggleWrap.emit()">{{ t('code.ed.wrap') }}</button>
    @if (status(); as s) { <span>{{ s.language === 'plaintext' ? t('code.ed.plainText') : s.language }}</span> }
  `,
})
export class EditorStatusBar {
  protected readonly t = t;
  readonly status = input<EditorStatus | null>(null);
  readonly wrap = input(false);
  readonly note = input<string | null>(null);
  readonly toggleWrap = output<void>();
}
