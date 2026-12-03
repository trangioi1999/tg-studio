import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { ProxyEntry } from '../../../core/protocol';
import { t } from '../../../i18n/translate';
import { ProxiesService } from '../../../services/app/proxies.service';
import { errorText } from '../../../shared/utils/errors';

const URL_OK = /^(https?|socks5h?):\/\/\S+$/i;

/**
 * Thêm/sửa proxy. A new one first picks Gateway (the env flow of AddAccountScreen, handed back
 * through `gateway`) or an HTTP/SOCKS proxy (this form).
 */
@Component({
  selector: 'tg-proxy-dialog',
  template: `
    <div class="ac-backdrop" (click)="closed.emit()">
      <div class="ac-dialog" role="dialog" aria-modal="true" aria-labelledby="px-title" (click)="$event.stopPropagation()" (keydown.escape)="closed.emit()">
        <div class="ac-dhead"><h3 id="px-title">{{ entry() ? t('proxies.editTitle') : t('proxies.addTitle') }}</h3></div>
        <div class="ac-body">
          @if (step() === 'choose') {
            <div class="px-kinds" role="radiogroup" [attr.aria-label]="t('proxies.type')">
              <button type="button" class="st-choice ac-kind" role="radio" aria-checked="false" (click)="gateway.emit()">
                <strong>{{ t('proxies.kindGateway') }}</strong><span>{{ t('proxies.kindGatewayLead') }}</span>
              </button>
              <button type="button" class="st-choice ac-kind" role="radio" aria-checked="false" (click)="step.set('form')">
                <strong>{{ t('proxies.kindProxy') }}</strong><span>{{ t('proxies.kindProxyLead') }}</span>
              </button>
            </div>
          } @else {
            <label class="st-field"><span>{{ t('accounts.name') }}</span>
              <input class="st-input" maxlength="40" [value]="name()" [placeholder]="t('proxies.namePlaceholder')" (input)="name.set($any($event.target).value)" />
            </label>
            <label class="st-field"><span>{{ t('network.url') }}</span>
              <input class="st-input mono" [class.bad]="urlBad()" [value]="url()" placeholder="http://proxy.example:3128" (input)="url.set($any($event.target).value)" />
              @if (urlBad()) { <span class="err" role="alert">{{ t('network.urlBad') }}</span> }
            </label>
            <div class="nw-two">
              <label class="st-field"><span>{{ t('network.user') }}</span><input class="st-input" autocomplete="off" [value]="username()" (input)="username.set($any($event.target).value)" /></label>
              <label class="st-field"><span>{{ t('network.password') }}</span><input class="st-input" type="password" autocomplete="off" [placeholder]="entry()?.hasPassword ? t('network.passwordSaved') : ''" (input)="password.set($any($event.target).value || undefined)" /></label>
            </div>
            <label class="st-field"><span>{{ t('network.noProxy') }}</span>
              <input class="st-input mono" [value]="noProxy()" placeholder="*.corp.example, 10.0.0.0/8" (input)="noProxy.set($any($event.target).value)" />
              <span class="hint">{{ t('network.noProxyHint') }}</span>
            </label>
            @if (error(); as e) { <p class="ac-error" role="alert">{{ e }}</p> }
          }
        </div>
        <div class="ac-foot">
          <button type="button" class="btn" (click)="closed.emit()">{{ t('common.cancel') }}</button>
          @if (step() === 'form') {
            <button type="button" class="btn primary" [disabled]="busy() || !url().trim() || urlBad()" (click)="save()">{{ t('common.save') }}</button>
          }
        </div>
      </div>
    </div>
  `,
})
export class ProxyDialog implements OnInit {
  protected readonly t = t;
  private readonly proxies = inject(ProxiesService);
  /** null: a new proxy. */
  readonly entry = input<ProxyEntry | null>(null);
  readonly closed = output<void>();
  /** The user picked Gateway: the parent opens the gateway flow. */
  readonly gateway = output<void>();
  readonly step = signal<'choose' | 'form'>('choose');
  readonly name = signal('');
  readonly url = signal('');
  readonly username = signal('');
  readonly noProxy = signal('');
  /** Typed this time; undefined keeps the saved one. */
  readonly password = signal<string | undefined>(undefined);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly urlBad = computed(() => !!this.url().trim() && !URL_OK.test(this.url().trim()));

  ngOnInit(): void {
    const e = this.entry();
    if (!e) return;
    this.step.set('form');
    this.name.set(e.name);
    this.url.set(e.url);
    this.username.set(e.username);
    this.noProxy.set(e.noProxy);
  }

  async save(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    const e = this.entry();
    try {
      await this.proxies.save({ id: e?.id ?? '', name: this.name().trim(), url: this.url().trim(), username: this.username().trim(), noProxy: this.noProxy().trim(),
        hasPassword: !!e?.hasPassword, tested: e?.tested ?? null }, this.password());
      this.closed.emit();
    } catch (err) {
      this.error.set(errorText(err));
    } finally {
      this.busy.set(false);
    }
  }
}
