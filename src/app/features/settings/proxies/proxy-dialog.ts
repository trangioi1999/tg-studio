import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { AgentBackend } from '../../../core/backend';
import { Account, ConfigItem, GatewayModel, ProxyEntry } from '../../../core/protocol';
import { I18nKey, t } from '../../../i18n/translate';
import { AccountsService } from '../../../services/agents/accounts.service';
import { ProxiesService } from '../../../services/app/proxies.service';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { PastedItem, looksSecret, parseConfigPaste, skipReason } from '../../../shared/utils/config-paste';
import { errorText } from '../../../shared/utils/errors';

const URL_OK = /^(https?|socks5h?):\/\/\S+$/i;
type Kind = 'gateway' | 'http' | 'socks';
/** A row of the env table; `saved`: a secret already in the Keychain, kept unless a value is typed. */
type Row = PastedItem & { saved?: boolean };

const TAGS: Record<string, I18nKey> = {
  ANTHROPIC_BASE_URL: 'proxies.tag.url',
  ANTHROPIC_MODEL: 'proxies.tag.model',
  ANTHROPIC_DEFAULT_OPUS_MODEL: 'proxies.tag.opus',
  ANTHROPIC_DEFAULT_SONNET_MODEL: 'proxies.tag.sonnet',
  ANTHROPIC_DEFAULT_HAIKU_MODEL: 'proxies.tag.haiku',
};

/**
 * Thêm/sửa proxy (board `AddAccountScreen`): Gateway (env) | HTTP | SOCKS5. A gateway is a Claude
 * account of kind `gateway` (env table or pasted JSON, secrets to the Keychain); HTTP and SOCKS5 are
 * saved proxies. "Use it now in Network" picks the saved one in the same radio group as Mạng.
 */
@Component({
  selector: 'tg-proxy-dialog',
  imports: [AgentAvatar],
  template: `
    <div class="ac-backdrop" (click)="closed.emit()">
      <div class="ac-dialog gw-dialog" role="dialog" aria-modal="true" aria-labelledby="px-title" (click)="$event.stopPropagation()" (keydown.escape)="closed.emit()">
        <div class="gw-head">
          <b id="px-title">{{ editing() ? t('proxies.editTitle') : t('proxies.addTitle') }}</b>
          @if (!editing()) {
            <span class="gw-seg" role="tablist" [attr.aria-label]="t('proxies.type')">
              @for (k of kinds; track k.id) {
                <button type="button" role="tab" [attr.aria-selected]="kind() === k.id" (click)="kind.set(k.id)">{{ t(k.label) }}</button>
              }
            </span>
          }
          <button type="button" class="icon-btn gw-close" [attr.aria-label]="t('common.close')" (click)="closed.emit()"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
        </div>
        <div class="gw-body">
          @if (kind() === 'gateway') {
            <div class="gw-title"><tg-agent-avatar agent="claude" [size]="22" /><b>{{ t('proxies.gwTitle') }}</b><span>{{ t('proxies.gwLead') }}</span></div>
            <div class="gw-modes">
              <span class="gw-seg" role="group" [attr.aria-label]="t('proxies.gwInput')">
                <button type="button" [attr.aria-pressed]="mode() === 'env'" (click)="mode.set('env')">{{ t('proxies.gwEnv') }}</button>
                <button type="button" [attr.aria-pressed]="mode() === 'json'" (click)="toJson()">{{ t('proxies.gwJson') }}</button>
              </span>
              <span class="gw-note">{{ t('proxies.gwSameKeys') }}</span>
            </div>
            @if (mode() === 'env') {
              <div class="gw-table">
                @for (r of rows(); track $index; let i = $index) {
                  <div class="gw-row" [class.skip]="!!r.skipped">
                    <input class="mono gw-key" [attr.aria-label]="t('proxies.gwKey')" [value]="r.key" placeholder="ANTHROPIC_…" spellcheck="false" (input)="setKey(i, $any($event.target).value)" />
                    <input class="mono gw-val" [type]="r.secret ? 'password' : 'text'" autocomplete="off" spellcheck="false" [attr.aria-label]="t('proxies.gwValue', { key: r.key })"
                      [value]="r.value" [placeholder]="r.saved ? '••••••••••••' : ''" (input)="setValue(i, $any($event.target).value)" />
                    <span class="gw-tag" [attr.data-tone]="r.skipped ? 'skip' : r.secret ? 'secret' : null">{{ tag(r) }}</span>
                    <button type="button" class="gw-x" [attr.aria-label]="t('proxies.gwRemove', { key: r.key })" (click)="removeRow(i)">×</button>
                  </div>
                }
                <div class="gw-add"><button type="button" class="link" (click)="addRow()">+ {{ t('proxies.gwAdd') }}</button><span>{{ t('proxies.gwAddNote') }}</span></div>
              </div>
            } @else {
              <textarea class="mono gw-paste" rows="12" spellcheck="false" [attr.aria-label]="t('proxies.gwJson')" [value]="pasted()" (input)="paste($any($event.target).value)"></textarea>
              @if (pasteError(); as e) { <p class="ac-error" role="alert">{{ e }}</p> }
            }
            <label class="gw-field"><span class="st-lbl">{{ t('accounts.name') }}</span>
              <input class="st-input" maxlength="40" [value]="name()" [placeholder]="suggested()" (input)="name.set($any($event.target).value)" />
            </label>
            @switch (check()) {
              @case ('ok') {
                <div class="gw-check ok"><b>✓ {{ t('proxies.gwConnected') }}</b><span class="mono">{{ modelsText() }}</span>
                  <button type="button" class="btn sm" (click)="test()">{{ t('proxies.gwTestAgain') }}</button></div>
              }
              @case ('fail') {
                <div class="gw-check fail"><b>{{ t('proxies.failed') }}</b><span class="mono">{{ error() }}</span>
                  <button type="button" class="btn sm" (click)="test()">{{ t('proxies.gwTestAgain') }}</button></div>
              }
              @case ('checking') { <div class="gw-check"><span class="spin" aria-hidden="true"></span>{{ t('accounts.gwChecking') }}</div> }
              @default {
                <div class="gw-check"><span>{{ t('proxies.notTested') }}</span>
                  <button type="button" class="btn sm" [disabled]="!url()" (click)="test()">{{ t('proxies.test') }}</button></div>
              }
            }
          } @else {
            <label class="st-field"><span>{{ t('accounts.name') }}</span>
              <input class="st-input" maxlength="40" [value]="name()" [placeholder]="t('proxies.namePlaceholder')" (input)="name.set($any($event.target).value)" />
            </label>
            <label class="st-field"><span>{{ t('network.url') }}</span>
              <input class="st-input mono" [class.bad]="urlBad()" [value]="proxyUrl()" [placeholder]="kind() === 'socks' ? 'socks5://127.0.0.1:1080' : 'http://proxy.example:3128'" (input)="proxyUrl.set($any($event.target).value)" />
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
          @if (kind() === 'gateway' && saveError(); as e) { <p class="ac-error" role="alert">{{ e }}</p> }
        </div>
        <div class="gw-foot">
          <button type="button" class="btn" (click)="closed.emit()">{{ t('common.cancel') }}</button>
          <label class="ac-usenew"><input type="checkbox" [checked]="useNow()" (change)="useNow.set($any($event.target).checked)" />{{ t('proxies.useNow') }}</label>
          <button type="button" class="btn cn-dark gw-save" [disabled]="busy() || !canSave()" (click)="save()">{{ t('proxies.saveProxy') }}</button>
        </div>
      </div>
    </div>
  `,
})
export class ProxyDialog implements OnInit {
  protected readonly t = t;
  private readonly proxies = inject(ProxiesService);
  private readonly accounts = inject(AccountsService);
  private readonly backend = inject(AgentBackend);
  /** A saved proxy to edit; null: a new one. */
  readonly entry = input<ProxyEntry | null>(null);
  /** A gateway account to edit. */
  readonly account = input<Account | null>(null);
  readonly closed = output<void>();

  protected readonly kinds: { id: Kind; label: I18nKey }[] = [
    { id: 'gateway', label: 'proxies.kindGatewayEnv' }, { id: 'http', label: 'proxies.kindHttp' }, { id: 'socks', label: 'proxies.kindSocks' },
  ];
  readonly kind = signal<Kind>('gateway');
  readonly mode = signal<'env' | 'json'>('env');
  readonly name = signal('');
  readonly proxyUrl = signal('');
  readonly username = signal('');
  readonly noProxy = signal('');
  /** Typed this time; undefined keeps the saved one. */
  readonly password = signal<string | undefined>(undefined);
  readonly rows = signal<Row[]>([
    { key: 'ANTHROPIC_BASE_URL', value: '', target: 'env', secret: false },
    { key: 'ANTHROPIC_AUTH_TOKEN', value: '', target: 'env', secret: true },
  ]);
  protected readonly pasted = signal('');
  protected readonly pasteError = signal<string | null>(null);
  readonly useNow = signal(true);
  protected readonly check = signal<'idle' | 'checking' | 'ok' | 'fail'>('idle');
  protected readonly models = signal<GatewayModel[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly saveError = signal<string | null>(null);
  protected readonly editing = computed(() => !!this.entry() || !!this.account());
  protected readonly urlBad = computed(() => !!this.proxyUrl().trim() && !URL_OK.test(this.proxyUrl().trim()));
  protected readonly url = computed(() => this.rows().find((r) => r.key === 'ANTHROPIC_BASE_URL')?.value.trim() ?? '');
  protected readonly suggested = computed(() => {
    try { return new URL(this.url()).host.split('.')[0] || 'gateway'; } catch { return 'gateway'; }
  });
  protected readonly canSave = computed(() =>
    this.kind() === 'gateway' ? !!this.url() && !this.pasteError() : !!this.proxyUrl().trim() && !this.urlBad(),
  );
  protected readonly modelsText = computed(() => {
    const ids = this.models().map((m) => m.id);
    return t('accounts.modelsCount', { n: ids.length }) + (ids.length ? ' · ' + ids.slice(0, 3).join(', ') + (ids.length > 3 ? ' …' : '') : '');
  });

  ngOnInit(): void {
    const a = this.account();
    if (a) {
      this.kind.set('gateway');
      this.name.set(a.name);
      this.rows.set(a.items.map((i) => ({ key: i.key, value: i.value ?? '', target: i.target, secret: i.secret, saved: i.secret && i.value === null })));
      this.useNow.set(this.accounts.active('claude') === a.id);
      return;
    }
    const e = this.entry();
    if (!e) return;
    this.kind.set(/^socks/i.test(e.url) ? 'socks' : 'http');
    this.name.set(e.name);
    this.proxyUrl.set(e.url);
    this.username.set(e.username);
    this.noProxy.set(e.noProxy);
    this.useNow.set(this.proxies.current()?.id === e.id);
  }

  /** Gateway URL, Keychain, Default model, Opus → …, Option, or why it is ignored. */
  protected tag(r: Row): string {
    if (r.skipped) return t('proxies.tag.ignored', { why: t(`proxies.skip.${r.skipped}` as I18nKey) });
    if (r.secret) return t('proxies.tag.keychain');
    const key = TAGS[r.key.toUpperCase()];
    return key ? t(key) : t('proxies.tag.option');
  }

  protected setKey(i: number, key: string): void {
    const skipped = skipReason(key.trim());
    this.rows.update((rows) => rows.map((r, j) => (j === i ? { key: key.trim(), value: r.value, target: r.target, secret: r.secret || looksSecret(key, r.value), saved: r.saved, ...(skipped ? { skipped } : {}) } : r)));
    this.check.set('idle');
  }

  protected setValue(i: number, value: string): void {
    this.rows.update((rows) => rows.map((r, j) => (j === i ? { ...r, value, secret: r.secret || looksSecret(r.key, value) } : r)));
    this.check.set('idle');
  }

  protected addRow(): void {
    this.rows.update((rows) => [...rows, { key: '', value: '', target: 'env', secret: false }]);
  }

  protected removeRow(i: number): void {
    this.rows.update((rows) => rows.filter((_, j) => j !== i));
  }

  /** Paste JSON starts from what the table has, as a settings.json `env` block. */
  protected toJson(): void {
    const env = Object.fromEntries(this.rows().filter((r) => r.key && !r.saved).map((r) => [r.key, r.value]));
    this.pasted.set(JSON.stringify({ env }, null, 2));
    this.pasteError.set(null);
    this.mode.set('json');
  }

  /** The paste replaces the table at once; secrets already saved stay unless pasted again. */
  paste(text: string): void {
    this.pasted.set(text);
    const parsed = parseConfigPaste(text);
    if (parsed.error) { this.pasteError.set(t(parsed.error.message, { line: parsed.error.line })); return; }
    this.pasteError.set(null);
    const keep = this.rows().filter((r) => r.saved && !parsed.items.some((p) => p.key === r.key));
    this.rows.set([...parsed.items, ...keep]);
    this.check.set('idle');
  }

  /** Lists the gateway's models with the URL and token typed (or saved). */
  async test(): Promise<void> {
    if (!this.url()) return;
    this.check.set('checking');
    this.error.set(null);
    const token = this.rows().find((r) => r.key === 'ANTHROPIC_AUTH_TOKEN')?.value || null;
    try {
      this.models.set(await this.backend.gatewayModels(this.url(), token, this.account()?.id ?? null));
      this.check.set('ok');
    } catch (e) {
      this.error.set(errorText(e));
      this.check.set('fail');
    }
  }

  async save(): Promise<void> {
    if (!this.canSave()) return;
    this.busy.set(true);
    this.error.set(null);
    this.saveError.set(null);
    try {
      if (this.kind() === 'gateway') await this.saveGateway();
      else await this.saveProxy();
      this.closed.emit();
    } catch (err) {
      if (this.kind() === 'gateway') this.saveError.set(errorText(err)); else this.error.set(errorText(err));
    } finally {
      this.busy.set(false);
    }
  }

  private async saveGateway(): Promise<void> {
    const base = this.account();
    const items: ConfigItem[] = [];
    const secrets: Record<string, string> = {};
    for (const r of this.rows()) {
      if (!r.key || r.skipped) continue;
      items.push({ key: r.key, value: r.secret ? null : r.value, secret: r.secret, target: r.target });
      if (r.secret && r.value) secrets[r.key] = r.value;
    }
    const account: Account = { id: base?.id ?? '', agent: 'claude', name: this.name().trim() || this.suggested(), kind: 'gateway', items, viaGateway: null, createdAt: base?.createdAt ?? 0 };
    const saved = await this.accounts.save(account, secrets);
    await this.proxies.load();
    if (this.useNow()) await this.proxies.use({ kind: 'gateway', id: saved.id, account: saved });
  }

  private async saveProxy(): Promise<void> {
    const e = this.entry();
    const before = new Set(this.proxies.list().map((p) => p.id));
    await this.proxies.save({ id: e?.id ?? '', name: this.name().trim(), url: this.proxyUrl().trim(), username: this.username().trim(), noProxy: this.noProxy().trim(),
      hasPassword: !!e?.hasPassword, tested: e?.tested ?? null }, this.password());
    const saved = e ? this.proxies.list().find((p) => p.id === e.id) : this.proxies.list().find((p) => !before.has(p.id));
    if (this.useNow() && saved) await this.proxies.use({ kind: 'proxy', id: saved.id, entry: saved });
  }
}
