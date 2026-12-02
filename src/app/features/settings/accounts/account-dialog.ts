import { Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { AgentBackend } from '../../../core/backend';
import { Account, AccountKind, AgentId, ConfigItem, GatewayModel } from '../../../core/protocol';
import { I18nKey, t } from '../../../i18n/translate';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { AccountsService } from '../../../services/agents/accounts.service';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { PastedItem, parseConfigPaste } from '../../../shared/utils/config-paste';
import { errorText } from '../../../shared/utils/errors';

type Step = 'edit' | 'login' | 'done';

/** Adds or edits one account: its kind, a gateway (form or pasted JSON), cc-gateway, sign-in. */
@Component({
  selector: 'tg-account-dialog',
  imports: [AgentAvatar],
  template: `
    <div class="ac-backdrop" (click)="close()">
      <form class="ac-dialog" [class.wide]="mode() === 'paste' && kind() === 'gateway'" role="dialog" aria-modal="true" aria-labelledby="ac-title"
        (click)="$event.stopPropagation()" (keydown.escape)="close()" (submit)="$event.preventDefault(); save()">
        <header class="ac-dhead">
          <tg-agent-avatar [agent]="agent()" [size]="20" />
          <h3 id="ac-title">{{ title() }}</h3>
          <span class="spacer"></span>
          @if (step() === 'edit' && kind() === 'gateway') {
            <div class="ap-options" role="group">
              <button type="button" [attr.aria-pressed]="mode() === 'form'" (click)="mode.set('form')">{{ t('accounts.formMode') }}</button>
              <button type="button" [attr.aria-pressed]="mode() === 'paste'" (click)="mode.set('paste')">{{ t('accounts.pasteMode') }}</button>
            </div>
          }
          <button type="button" class="icon-btn" [attr.aria-label]="t('common.close')" (click)="close()"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
        </header>

        @switch (step()) {
          @case ('edit') {
            <div class="ac-body">
              @if (!account()) {
                <div class="ac-kinds" role="radiogroup">
                  @for (k of kinds(); track k) {
                    <button type="button" role="radio" class="ac-kind" [attr.aria-checked]="kind() === k" (click)="kind.set(k)">
                      <strong>{{ t(kindKey(k)) }}</strong><span>{{ t(kindLeadKey(k)) }}</span>
                    </button>
                  }
                </div>
              }
              <label class="field">{{ t('accounts.name') }}<input [value]="name()" [placeholder]="t('accounts.namePlaceholder')" maxlength="40" (input)="name.set($any($event.target).value)" required /></label>

              @switch (kind()) {
                @case ('subscription') {
                  @if (agent() === 'claude') {
                    <div class="ac-via-edit">
                      <label class="ac-check"><input type="checkbox" [checked]="ccOn()" (change)="ccOn.set($any($event.target).checked)" /> {{ t('accounts.via') }}</label>
                      @if (ccOn()) {
                        <label class="field">{{ t('accounts.viaUrl') }}<input class="mono" [value]="ccUrl()" placeholder="https://cc-gateway.example.workers.dev" (input)="ccUrl.set($any($event.target).value)" required /></label>
                        <label class="field">{{ t('accounts.viaToken') }}<input class="mono" type="password" autocomplete="off" [value]="ccToken()" [placeholder]="account() ? t('accounts.keepSecret') : ''" (input)="ccToken.set($any($event.target).value)" /></label>
                      }
                    </div>
                  }
                }
                @case ('apiKey') {
                  <label class="field">{{ t('accounts.apiKey') }}<input class="mono" type="password" autocomplete="off" [value]="apiKey()" [placeholder]="account() ? t('accounts.keepSecret') : ''" (input)="apiKey.set($any($event.target).value)" /></label>
                }
                @case ('gateway') {
                  @if (mode() === 'form') {
                    <div class="ac-two">
                      <label class="field">{{ t('accounts.gatewayUrl') }}<input class="mono" [value]="gwUrl()" placeholder="https://tg-gateway.example.workers.dev" (input)="gwUrl.set($any($event.target).value)" required /></label>
                      <label class="field">{{ t('accounts.gatewayKey') }}<input class="mono" type="password" autocomplete="off" [value]="gwKey()" [placeholder]="account() ? t('accounts.keepSecret') : ''" (input)="gwKey.set($any($event.target).value)" /></label>
                    </div>
                    <div class="ac-models">
                      <button type="button" class="btn sm" [disabled]="!gwUrl() || loadingModels()" (click)="loadModels()">{{ t('accounts.loadModels') }}</button>
                      @if (models().length) { <span class="ac-res">{{ t('accounts.modelsCount', { n: models().length }) }}</span> }
                    </div>
                    <div class="ac-two">
                      <label class="field">{{ t('accounts.defaultModel') }}
                        <select [value]="gwModel()" (change)="gwModel.set($any($event.target).value)">
                          <option value="">{{ t('accounts.modelAuto') }}</option>
                          @for (m of modelChoices(gwModel()); track m.id) { <option [value]="m.id" [selected]="m.id === gwModel()">{{ m.id }} · {{ routeLabel(m.route) }}</option> }
                        </select>
                      </label>
                      <label class="field">{{ t('accounts.lightModel') }}
                        <select [value]="gwLight()" (change)="gwLight.set($any($event.target).value)">
                          <option value="">{{ t('accounts.modelAuto') }}</option>
                          @for (m of modelChoices(gwLight()); track m.id) { <option [value]="m.id" [selected]="m.id === gwLight()">{{ m.id }} · {{ routeLabel(m.route) }}</option> }
                        </select>
                      </label>
                    </div>
                  } @else {
                    <div class="ac-paste">
                      <div class="ac-paste-in">
                        <label class="field">{{ t('accounts.pasteLabel') }}<textarea class="mono" rows="14" spellcheck="false" [value]="pasted()" (input)="paste($any($event.target).value)"></textarea></label>
                        <p class="dim ac-hint">{{ t('accounts.pasteHint') }}</p>
                        @if (agent() === 'claude') { <button type="button" class="btn sm" (click)="importSettings()">{{ t('accounts.importSettings') }}</button> }
                      </div>
                      <div class="ac-paste-out">
                        @if (parsed().error; as e) { <p class="ac-error" role="alert">{{ t(e.message, { line: e.line }) }}</p> }
                        @else if (rows().length) {
                          <p class="ac-sum">{{ t('accounts.sum', { n: rows().length, secret: secretCount(), skip: skipCount() }) }}</p>
                          <div class="ac-table-wrap"><table class="ac-table">
                            <thead><tr><th>{{ t('accounts.colKey') }}</th><th>{{ t('accounts.colValue') }}</th><th>{{ t('accounts.colWhere') }}</th><th><span class="sr-only">{{ t('accounts.toggleSecret') }}</span></th></tr></thead>
                            <tbody>
                              @for (r of rows(); track r.key; let i = $index) {
                                <tr [class.skip]="!!r.skipped">
                                  <td class="mono ac-key">{{ r.key }}</td>
                                  <td>
                                    <span class="ac-val mono" [class.sec]="r.secret">{{ r.secret ? mask(r.value) : r.value }}</span>
                                    @if (r.skipped) { <span class="ac-why">{{ t(skipKey(r)) }}</span> }
                                  </td>
                                  <td><span class="ac-where" [attr.data-where]="where(r)">{{ t(whereKey(r)) }}</span></td>
                                  <td>@if (!r.skipped) { <button type="button" class="ac-lock" [attr.aria-pressed]="r.secret" [attr.aria-label]="t('accounts.toggleSecret')" (click)="toggleSecret(i)"><svg class="ic sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/>@if (r.secret) { <path d="M8 11V7a4 4 0 0 1 8 0v4"/> } @else { <path d="M8 11V7a4 4 0 0 1 7.5-2"/> }</svg></button> }</td>
                                </tr>
                              }
                            </tbody>
                          </table></div>
                        }
                        <p class="dim ac-hint">{{ t('accounts.secretNote') }}</p>
                      </div>
                    </div>
                  }
                }
              }
              @if (error(); as e) { <p class="ac-error" role="alert">{{ e }}</p> }
            </div>
            <footer class="ac-foot">
              <button type="button" class="btn sm" (click)="close()">{{ t('common.cancel') }}</button>
              <button type="submit" class="btn primary sm ac-save" [disabled]="busy() || !canSave()">{{ saveLabel() }}</button>
            </footer>
          }
          @case ('login') {
            <div class="ac-body">
              <pre class="ac-term mono">{{ output() }}</pre>
              <p class="ac-wait"><span class="spin"></span> {{ t('accounts.loginWaiting') }}</p>
              <p class="dim ac-hint">{{ t('accounts.loginNote', { agent: meta[agent()].name }) }}</p>
            </div>
            <footer class="ac-foot"><button type="button" class="btn sm" (click)="close()">{{ t('common.close') }}</button></footer>
          }
          @case ('done') {
            <div class="ac-body"><p>{{ t('accounts.loginDone', { email: doneEmail() }) }}</p></div>
            <footer class="ac-foot"><button type="button" class="btn primary sm" (click)="close()">{{ t('accounts.done') }}</button></footer>
          }
        }
      </form>
    </div>
  `,
})
export class AccountDialog implements OnInit {
  protected readonly t = t;
  protected readonly meta = AGENT_META;
  private readonly accounts = inject(AccountsService);
  private readonly backend = inject(AgentBackend);
  private readonly destroy = inject(DestroyRef);
  readonly agent = input.required<AgentId>();
  /** null: a new account. */
  readonly account = input<Account | null>(null);
  /** Straight to the sign-in of an existing account. */
  readonly loginOnly = input(false);
  readonly closed = output<void>();

  readonly kind = signal<AccountKind>('subscription');
  readonly mode = signal<'form' | 'paste'>('form');
  protected readonly step = signal<Step>('edit');
  protected readonly name = signal('');
  protected readonly apiKey = signal('');
  protected readonly ccOn = signal(false);
  protected readonly ccUrl = signal('');
  protected readonly ccToken = signal('');
  protected readonly gwUrl = signal('');
  protected readonly gwKey = signal('');
  protected readonly gwModel = signal('');
  protected readonly gwLight = signal('');
  protected readonly models = signal<GatewayModel[]>([]);
  protected readonly loadingModels = signal(false);
  protected readonly pasted = signal('');
  protected readonly rows = signal<PastedItem[]>([]);
  protected readonly parsed = computed(() => parseConfigPaste(this.pasted()));
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly output = signal('');
  protected readonly doneEmail = signal('');
  private poll: ReturnType<typeof setInterval> | null = null;

  protected readonly kinds = computed<AccountKind[]>(() => (this.agent() === 'claude' ? ['subscription', 'apiKey', 'gateway'] : ['subscription', 'apiKey']));
  protected readonly title = computed(() => {
    const a = this.account();
    return a ? t('accounts.editTitle', { name: a.name }) : t('accounts.addTitle', { agent: AGENT_META[this.agent()].name });
  });
  protected readonly kept = computed(() => this.rows().filter((r) => !r.skipped));
  protected readonly secretCount = computed(() => this.kept().filter((r) => r.secret).length);
  protected readonly skipCount = computed(() => this.rows().length - this.kept().length);
  protected readonly saveLabel = computed(() => (this.kind() === 'gateway' && this.mode() === 'paste' ? t('accounts.saveN', { n: this.kept().length }) : t('common.save')));
  protected readonly canSave = computed(() => {
    if (!this.name().trim()) return false;
    if (this.kind() === 'gateway') return this.mode() === 'paste' ? this.kept().some((r) => r.key === 'ANTHROPIC_BASE_URL') : !!this.gwUrl().trim();
    if (this.kind() === 'subscription' && this.ccOn()) return !!this.ccUrl().trim();
    return true;
  });

  ngOnInit(): void {
    this.destroy.onDestroy(() => this.stopPolling());
    const a = this.account();
    if (!a) return;
    this.kind.set(a.kind);
    this.name.set(a.name);
    this.ccOn.set(!!a.viaGateway?.enabled);
    this.ccUrl.set(a.viaGateway?.url ?? '');
    const value = (key: string) => a.items.find((i) => i.key === key)?.value ?? '';
    this.gwUrl.set(value('ANTHROPIC_BASE_URL'));
    this.gwModel.set(value('ANTHROPIC_MODEL'));
    this.gwLight.set(value('ANTHROPIC_DEFAULT_HAIKU_MODEL'));
    const known = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL'];
    if (a.kind === 'gateway' && a.items.some((i) => !known.includes(i.key))) {
      this.mode.set('paste');
      this.rows.set(a.items.map((i) => ({ key: i.key, value: i.value ?? '', target: i.target, secret: i.secret })));
    }
    if (this.loginOnly()) void this.login(a);
  }

  protected kindKey(k: AccountKind): I18nKey { return `accounts.kind.${k}` as I18nKey; }
  protected kindLeadKey(k: AccountKind): I18nKey { return `accounts.kindLead.${k}` as I18nKey; }
  protected routeLabel(route: string): string { return t(`accounts.route.${route}` as I18nKey); }
  protected where(r: PastedItem): string { return r.skipped ? 'skip' : r.secret ? 'secret' : r.target; }
  protected whereKey(r: PastedItem): I18nKey { return `accounts.where.${this.where(r)}` as I18nKey; }
  protected skipKey(r: PastedItem): I18nKey { return `accounts.skip.${r.skipped}` as I18nKey; }
  protected mask(value: string): string { return value ? `••••••••${value.length > 8 ? ' ' + value.slice(-4) : ''}` : '••••••••'; }

  /** The gateway's models, and a saved choice it no longer lists. */
  protected modelChoices(current: string): GatewayModel[] {
    const list = this.models();
    return current && !list.some((m) => m.id === current) ? [{ id: current, route: 'kiro' }, ...list] : list;
  }

  /** A paste is split at once; the lock of each row starts from the guess. */
  paste(text: string): void {
    this.pasted.set(text);
    this.rows.set(parseConfigPaste(text).items);
  }

  protected toggleSecret(index: number): void {
    this.rows.update((rows) => rows.map((r, i) => (i === index ? { ...r, secret: !r.secret } : r)));
  }

  protected async importSettings(): Promise<void> {
    try { this.paste(await this.backend.importClaudeSettings()); } catch (e) { this.error.set(errorText(e)); }
  }

  protected async loadModels(): Promise<void> {
    this.loadingModels.set(true);
    this.error.set(null);
    try {
      this.models.set(await this.backend.gatewayModels(this.gwUrl(), this.gwKey() || null, this.account()?.id ?? null));
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.loadingModels.set(false);
    }
  }

  /** What is saved: items without secret values, and the secret values typed this time. */
  private draft(): { account: Account; secrets: Record<string, string> } {
    const base = this.account();
    const env = (key: string, value: string | null, secret = false): ConfigItem => ({ key, value: secret ? null : value, secret, target: 'env' });
    let items: ConfigItem[] = [];
    const secrets: Record<string, string> = {};
    let viaGateway = null;
    switch (this.kind()) {
      case 'subscription':
        if (this.agent() === 'claude' && (this.ccOn() || base?.viaGateway)) {
          viaGateway = { url: this.ccUrl().trim() || base?.viaGateway?.url || '', enabled: this.ccOn() };
          if (this.ccToken()) secrets['cc-token'] = this.ccToken();
        }
        break;
      case 'apiKey':
        if (this.agent() === 'claude') {
          items = [env('ANTHROPIC_API_KEY', null, true)];
          if (this.apiKey()) secrets['ANTHROPIC_API_KEY'] = this.apiKey();
        }
        break;
      case 'gateway':
        if (this.mode() === 'paste') {
          for (const r of this.kept()) {
            items.push({ key: r.key, value: r.secret ? null : r.value, secret: r.secret, target: r.target });
            if (r.secret && r.value) secrets[r.key] = r.value;
          }
        } else {
          items = [env('ANTHROPIC_BASE_URL', this.gwUrl().trim()), env('ANTHROPIC_AUTH_TOKEN', null, true)];
          if (this.gwModel()) items.push(env('ANTHROPIC_MODEL', this.gwModel()));
          if (this.gwLight()) items.push(env('ANTHROPIC_DEFAULT_HAIKU_MODEL', this.gwLight()));
          if (this.gwKey()) secrets['ANTHROPIC_AUTH_TOKEN'] = this.gwKey();
        }
        break;
    }
    const account: Account = { id: base?.id ?? '', agent: this.agent(), name: this.name().trim(), kind: this.kind(), items, viaGateway, createdAt: base?.createdAt ?? 0 };
    return { account, secrets };
  }

  async save(): Promise<void> {
    if (!this.canSave() || this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      const { account, secrets } = this.draft();
      const saved = await this.accounts.save(account, secrets);
      if (saved.kind === 'apiKey' && saved.agent === 'codex' && this.apiKey()) await this.backend.codexApiLogin(saved.id, this.apiKey());
      // A new plan account (or one switched to a plan) signs in next.
      if (saved.kind === 'subscription' && !this.account()) await this.login(saved);
      else this.close();
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  private async login(account: Account): Promise<void> {
    this.step.set('login');
    try {
      const term = await this.backend.startLogin(account.id, 80, 14);
      const off = await this.backend.onTerminalOutput((id, data) => {
        if (id === term.id) this.output.update((o) => (o + data.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')).slice(-4000));
      });
      this.destroy.onDestroy(() => { off(); void this.backend.terminalClose(term.id); });
    } catch (e) {
      this.error.set(errorText(e));
    }
    this.poll = setInterval(async () => {
      const info = await this.backend.accountInfo(account.id).catch(() => null);
      if (info?.loggedIn) {
        this.stopPolling();
        this.doneEmail.set(info.email ?? account.name);
        this.step.set('done');
      }
    }, 2000);
  }

  private stopPolling(): void {
    if (this.poll) clearInterval(this.poll);
    this.poll = null;
  }

  close(): void {
    this.stopPolling();
    this.closed.emit();
  }
}

