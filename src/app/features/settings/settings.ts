import { ThemeService } from '../../services/app/theme.service';
import { Component, inject, signal } from '@angular/core';
import { AgentsPanel } from '../agents/agents-panel';
import { Integrations } from '../connections/integrations';
import { DiagnosticsService } from '../../services/app/diagnostics.service';
import { SettingsTab, UiService } from '../../services/app/ui.service';
import { VersionService } from '../../services/app/version.service';
import { Page } from '../../shared/ui/page';
import { PriceSettings } from './price-settings';

/** Cài đặt: everything that is set once, apart from the screens used while agents work. */
@Component({
  selector: 'tg-settings',
  imports: [AgentsPanel, Integrations, Page, PriceSettings],
  template: `
    <tg-page title="Cài đặt" lead="Giao diện, agent trên máy, kết nối đưa vào phiên của agent, ngân sách và giá, gói chẩn đoán.">
      <nav class="pg-tabs" role="tablist" aria-label="Mục cài đặt">
        @for (t of tabs; track t.id) {
          <button role="tab" [id]="'set-' + t.id" [attr.aria-selected]="ui.settingsTab() === t.id" (click)="ui.settingsTab.set(t.id)">{{ t.label }}</button>
        }
      </nav>
      <div role="tabpanel" [attr.aria-labelledby]="'set-' + ui.settingsTab()">
        @switch (ui.settingsTab()) {
          @case ('appearance') {
            <section class="ap-settings" aria-label="Giao diện">
              <div class="ap-description"><h2>Chế độ</h2><p>Theo hệ thống, tối (Kiln) hoặc sáng (Bisque).</p></div>
              <div class="ap-options" role="group" aria-label="Chế độ">
                @for (option of modes; track option.id) {
                  <button type="button" [attr.aria-pressed]="theme.mode() === option.id" (click)="theme.mode.set(option.id)">{{ option.label }}</button>
                }
              </div>
              <div class="ap-description"><h2>Màu nhấn</h2><p>Màu cho nút gửi, lựa chọn và con trỏ.</p></div>
              <div class="ap-swatches" role="group" aria-label="Màu nhấn">
                @for (option of accents; track option.id) {
                  <button class="ap-swatch" type="button" [attr.data-accent]="option.id" [attr.aria-label]="option.label" [attr.title]="option.label" [attr.aria-pressed]="theme.accent() === option.id" (click)="theme.accent.set(option.id)"></button>
                }
              </div>
              <div class="ap-description"><h2>Xem trước</h2><p>Hai mặt của cùng một bộ token.</p></div>
              <div class="ap-previews">
                @for (preview of previews; track preview.id) {
                  <div class="ap-preview" [attr.data-theme]="preview.id" [attr.data-accent]="theme.accent()">
                    <strong>{{ preview.label }}</strong>
                    <span class="ap-preview-accent"></span><span class="ap-preview-line"></span><span class="ap-preview-short"></span>
                  </div>
                }
              </div>
              <div class="ap-description"><h2>Chuyển động</h2><p>Đầy đủ, nhẹ hoặc tắt hiệu ứng chuyển động.</p></div>
              <div class="ap-options" role="group" aria-label="Chuyển động">
                @for (option of motions; track option.id) {
                  <button type="button" [attr.aria-pressed]="theme.motion() === option.id" (click)="theme.motion.set(option.id)">{{ option.label }}</button>
                }
              </div>
            </section>
          }
          @case ('agents') { <tg-agents-panel /> }
          @case ('connections') { <tg-integrations /> }
          @case ('prices') { <tg-price-settings /> }
          @case ('diagnostics') {
            <div class="set-section">
              <section class="pg-card set-card" aria-labelledby="set-diag-h">
                <div class="pg-card-head"><h2 id="set-diag-h">Gói chẩn đoán</h2></div>
                <div class="set-card-body">
                  <p class="dim">Lưu một tệp JSON vào thư mục Tải về: phiên bản, PATH đọc được, agent tìm thấy và các lỗi gần đây của giao diện. Không có khoá hay mật khẩu, và không gửi đi đâu; báo lỗi thì gửi tệp này.</p>
                  <div class="row-end">
                    <button class="btn primary sm" [disabled]="busy()" (click)="save()">Lưu gói chẩn đoán</button>
                  </div>
                  @if (diag.saved(); as p) { <p class="ok-text ellipsis" role="status" [title]="p">Đã lưu {{ p }}</p> }
                  @if (diag.failed(); as e) { <p class="error-text" role="alert">{{ e }}</p> }
                </div>
              </section>
              @if (version.current(); as v) {
                <p class="dim mono" [title]="version.title()">TG Studio v{{ v.version }} · commit {{ v.commit }}</p>
              }
            </div>
          }
        }
      </div>
    </tg-page>
  `,
})
export class Settings {
  protected readonly theme = inject(ThemeService);
  protected readonly modes = [{ id: 'system', label: 'Theo hệ thống' }, { id: 'dark', label: 'Tối' }, { id: 'light', label: 'Sáng' }] as const;
  protected readonly accents = [{ id: 'ember', label: 'Ember' }, { id: 'moss', label: 'Moss' }, { id: 'tide', label: 'Tide' }, { id: 'plum', label: 'Plum' }] as const;
  protected readonly motions = [{ id: 'full', label: 'Đầy đủ' }, { id: 'light', label: 'Nhẹ' }, { id: 'off', label: 'Tắt' }] as const;
  protected readonly previews = [{ id: 'kiln', label: 'Kiln' }, { id: 'bisque', label: 'Bisque' }] as const;
  protected readonly ui = inject(UiService);
  protected readonly diag = inject(DiagnosticsService);
  protected readonly version = inject(VersionService);
  protected readonly busy = signal(false);
  protected readonly tabs: { id: SettingsTab; label: string }[] = [
    { id: 'appearance', label: 'Giao diện' },
    { id: 'agents', label: 'Agent' },
    { id: 'connections', label: 'Kết nối' },
    { id: 'prices', label: 'Ngân sách và giá' },
    { id: 'diagnostics', label: 'Chẩn đoán' },
  ];

  protected async save(): Promise<void> {
    this.busy.set(true);
    try {
      await this.diag.export();
    } finally {
      this.busy.set(false);
    }
  }
}
