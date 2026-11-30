import { ThemeService } from '../../services/app/theme.service';
import { Component, computed, inject, signal } from '@angular/core';
import { AgentsPanel } from '../agents/agents-panel';
import { Integrations } from '../connections/integrations';
import { DiagnosticsService } from '../../services/app/diagnostics.service';
import { SettingsTab, UiService } from '../../services/app/ui.service';
import { VersionService } from '../../services/app/version.service';
import { Page } from '../../shared/ui/page';
import { PriceSettings } from './price-settings';
import { ResourceMeter } from '../../layout/resource-meter';
import { UsageScreen } from '../usage/usage-screen';
import { ProjectSettingsForm } from '../../layout/project-settings';
import { WorkspaceService } from '../../services/workspace.service';
import { I18nService, type LangPref } from '../../services/app/i18n.service';
import { t, type I18nKey } from '../../i18n/translate';

/** Cài đặt: every option of the app in one place, sections on the left (spec 5.7). */
@Component({
  selector: 'tg-settings',
  imports: [AgentsPanel, Integrations, Page, PriceSettings, ResourceMeter, UsageScreen, ProjectSettingsForm],
  template: `
    <tg-page [title]="t('settings.title')" [lead]="t('settings.lead')">
      <div class="set-layout">
        <nav class="set-nav" role="tablist" aria-orientation="vertical" [attr.aria-label]="t('settings.sections')">
          @for (tab of tabs; track tab.id) {
            <button class="set-nav-row" role="tab" [id]="'set-' + tab.id" [attr.aria-selected]="ui.settingsTab() === tab.id" (click)="ui.settingsTab.set(tab.id)">{{ t(tab.label) }}</button>
          }
        </nav>
        <div class="set-pane" role="tabpanel" [attr.aria-labelledby]="'set-' + ui.settingsTab()">
        @switch (ui.settingsTab()) {
          @case ('general') {
            <section class="ap-settings" [attr.aria-label]="t('settings.tab.general')">
              <div class="ap-description"><h2>{{ t('settings.langTitle') }}</h2><p>{{ t('settings.langLead') }}</p></div>
              <div class="ap-options" role="group" [attr.aria-label]="t('settings.langTitle')">
                @for (option of langs; track option.id) {
                  <button type="button" [attr.aria-pressed]="i18n.pref() === option.id" (click)="i18n.pref.set(option.id)">{{ t(option.label) }}</button>
                }
              </div>
            </section>
          }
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
          @case ('project') {
            <section class="set-section" aria-labelledby="set-project-h">
              <div class="ap-description"><h2 id="set-project-h">{{ projectName() || 'Dự án' }}</h2><p>Script chuẩn bị bản nháp mới và lệnh kiểm tra sau mỗi lượt agent sửa tệp, riêng cho dự án đang mở.</p></div>
              @if (workspace.folder()) {
                <tg-project-settings [root]="workspace.folder()" />
              } @else {
                <p class="dim">Mở một thư mục dự án trước.</p>
              }
            </section>
          }
          @case ('agents') { <tg-agents-panel /> }
          @case ('connections') { <tg-integrations /> }
          @case ('usage') {
            <tg-usage-screen />
            <div id="set-prices"><tg-price-settings /></div>
          }
          @case ('about') {
            <div class="set-section set-about">
              <section class="pg-card set-card" aria-labelledby="set-ver-h">
                <div class="pg-card-head"><h2 id="set-ver-h">Phiên bản</h2></div>
                <div class="set-card-body">
                  @if (version.label()) {
                    <div class="set-ver-row">
                      <span class="mono" [title]="version.title()">{{ version.label() }}@if (version.current(); as v) { · commit {{ v.commit }} }</span>
                      @if (version.latest()?.newer) { <span class="tag warn">có v{{ version.latest()!.latest }}</span> }
                      <span class="spacer"></span>
                      <button class="btn sm set-version" [class.newer]="version.latest()?.newer" [disabled]="version.checking()" [title]="version.title()" (click)="version.check()">{{ version.checking() ? 'Đang kiểm tra…' : 'Kiểm tra cập nhật' }}</button>
                    </div>
                    <p class="dim set-ver-note">{{ version.title() }}</p>
                  }
                </div>
              </section>
              <section class="pg-card set-card" aria-labelledby="set-res-h">
                <div class="pg-card-head"><h2 id="set-res-h">Tài nguyên</h2></div>
                <div class="set-card-body">
                  <p class="dim">RAM và CPU mà TG Studio cùng các agent đang dùng. Bấm để xem từng phiên và giải phóng bộ nhớ.</p>
                  <tg-resource-meter />
                </div>
              </section>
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
            </div>
          }
        }
        </div>
      </div>
    </tg-page>
  `,
})
export class Settings {
  protected readonly t = t;
  protected readonly i18n = inject(I18nService);
  protected readonly langs: { id: LangPref; label: I18nKey }[] = [
    { id: 'system', label: 'settings.langSystem' },
    { id: 'vi', label: 'settings.langVi' },
    { id: 'en', label: 'settings.langEn' },
  ];
  protected readonly theme = inject(ThemeService);
  protected readonly modes = [{ id: 'system', label: 'Theo hệ thống' }, { id: 'dark', label: 'Tối' }, { id: 'light', label: 'Sáng' }] as const;
  protected readonly accents = [{ id: 'ember', label: 'Ember' }, { id: 'moss', label: 'Moss' }, { id: 'tide', label: 'Tide' }, { id: 'plum', label: 'Plum' }] as const;
  protected readonly motions = [{ id: 'full', label: 'Đầy đủ' }, { id: 'light', label: 'Nhẹ' }, { id: 'off', label: 'Tắt' }] as const;
  protected readonly previews = [{ id: 'kiln', label: 'Kiln' }, { id: 'bisque', label: 'Bisque' }] as const;
  protected readonly ui = inject(UiService);
  protected readonly workspace = inject(WorkspaceService);
  protected readonly projectName = computed(() => this.workspace.folder().split(/[\\/]/).filter(Boolean).at(-1) ?? '');
  protected readonly diag = inject(DiagnosticsService);
  protected readonly version = inject(VersionService);
  protected readonly busy = signal(false);
  protected readonly tabs: { id: SettingsTab; label: I18nKey }[] = [
    { id: 'general', label: 'settings.tab.general' },
    { id: 'appearance', label: 'settings.tab.appearance' },
    { id: 'project', label: 'settings.tab.project' },
    { id: 'agents', label: 'settings.tab.agents' },
    { id: 'connections', label: 'settings.tab.connections' },
    { id: 'usage', label: 'settings.tab.usage' },
    { id: 'about', label: 'settings.tab.about' },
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
