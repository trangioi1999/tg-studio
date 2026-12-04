import { Component, DestroyRef, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { AgentBackend } from '../../../core/backend';
import { Account, AccountKind, AgentId, ConfigItem, GatewayModel, LoginBrowserState } from '../../../core/protocol';
import { I18nKey, t } from '../../../i18n/translate';
import { AGENT_META } from '../../../services/agents/agent-meta';
import { ACCOUNT_AGENTS, AccountsService } from '../../../services/agents/accounts.service';
import { UiService } from '../../../services/app/ui.service';
import { AgentAvatar } from '../../../shared/ui/agent-avatar';
import { PastedItem, parseConfigPaste } from '../../../shared/utils/config-paste';
import { errorText } from '../../../shared/utils/errors';
import { LoginBrowserPicker } from './login-browser';

/** choose: how to connect · connect: sign in, key or gateway · name: name it and use it. */
type Step = 'choose' | 'connect' | 'name';
/** The sign-in of a plan account, as the user sees it. */
type Login = 'idle' | 'waiting' | 'done' | 'timeout' | 'failed';

const LOGIN_TIMEOUT_S = 300;

/** Adds or edits one account in three steps (design A): choose, connect, name. */
@Component({
  selector: 'tg-account-dialog',
  imports: [AgentAvatar, LoginBrowserPicker],
  template: `
    @if (boardFlow()) {
    <div class="ac-backdrop" (click)="close()">
      <form class="ac-dialog ac-step" role="dialog" aria-modal="true" aria-labelledby="ac-title"
        (click)="$event.stopPropagation()" (keydown.escape)="close()" (submit)="$event.preventDefault(); primary()">
        <span class="ac-steplbl">{{ t('accounts.stepOf', { n: stepIndex() + 1, step: t(stepList[stepIndex()].label) }) }}</span>
        <b class="ac-steptitle" id="ac-title">{{ stepTitle() }}</b>
        @switch (step()) {
          @case ('choose') {
            <div class="ac-opts" role="radiogroup" [attr.aria-label]="t('accounts.howConnect')">
              @for (o of options; track o.id) {
                <button type="button" class="ac-opt" role="radio" [attr.aria-checked]="option() === o.id" (click)="pickOption(o.id)">
                  <tg-agent-avatar [agent]="o.agent" [size]="18" />
                  <span><b>{{ t(o.label) }}</b><small>{{ t(o.lead) }}</small></span>
                </button>
              }
            </div>
            @if (option() !== 'key') { <tg-login-browser [agent]="agentPick()" [state]="browserState()" (changed)="browserState.set($event)" /> }
          }
          @case ('connect') {
            @if (kind() === 'subscription') {
              <p class="ac-steplead">{{ t('accounts.termRuns') }} <span class="mono">{{ loginCmd() }}</span>{{ t('accounts.termFinish') }}</p>
              <div class="ac-term tg-terminal-scope" aria-live="polite">
                <span class="mono">$ {{ loginCmd() }}</span>
                @for (line of termLines(); track $index) { <span class="mono">{{ line }}</span> }
                <span class="mono ac-term-state" [attr.data-state]="login()">{{ termState() }}</span>
              </div>
              @if (login() === 'timeout' || login() === 'failed') {
                <div class="st-callout bad"><span>{{ error() ?? t('accounts.loginHint') }}</span></div>
              } @else if (login() === 'waiting') {
                <div class="ac-checking"><span class="spin" aria-hidden="true"></span>{{ t('accounts.checkingEvery') }}
                  <button type="button" class="link" [disabled]="!draftId()" (click)="restartLogin()">{{ t('accounts.reopen') }}</button></div>
              }
              @if (deviceCode(); as code) { <div class="st-callout"><span>{{ t('accounts.browser.code') }} <b class="mono ac-code">{{ code }}</b></span></div> }
              @if (login() !== 'done') { <tg-login-browser [agent]="agentPick()" [state]="browserState()" (changed)="browserState.set($event)" /> }
            } @else {
              <div class="ac-agents" role="group" [attr.aria-label]="t('accounts.forAgent')">
                @for (a of agents; track a) {
                  <button type="button" [attr.aria-pressed]="agentPick() === a" (click)="agentPick.set(a)"><tg-agent-avatar [agent]="a" [size]="16" />{{ meta[a].name }}</button>
                }
              </div>
              <label class="ac-namefield"><span class="st-lbl">{{ t('accounts.apiKey') }}</span>
                <input class="st-input mono" type="password" autocomplete="off" [value]="apiKey()" [placeholder]="agentPick() === 'codex' ? 'sk-…' : 'sk-ant-…'" (input)="apiKey.set($any($event.target).value)" />
                <small>{{ t('accounts.keyKept') }}</small>
              </label>
            }
          }
          @case ('name') {
            @if (kind() === 'subscription' && doneEmail()) {
              <div class="ac-ok"><span aria-hidden="true">✓</span><span>{{ doneEmail() }}@if (plan()) { · {{ plan() }} }</span></div>
            }
            <label class="ac-namefield"><span class="st-lbl">{{ t('accounts.accountName') }}</span>
              <input class="st-input" [value]="name()" [placeholder]="t('accounts.namePlaceholder')" maxlength="40" (input)="name.set($any($event.target).value)" required />
            </label>
            <label class="ac-usenew"><input type="checkbox" [checked]="useNow()" (change)="useNow.set($any($event.target).checked)" />{{ t('accounts.useNewChats') }}</label>
            @if (agentPick() === 'claude') {
              <details class="ac-details" [open]="ccOn()">
                <summary>{{ t('accounts.advancedCc') }}</summary>
                <div class="ac-details-body">
                  <label class="ac-check"><input type="checkbox" [checked]="ccOn()" (change)="ccOn.set($any($event.target).checked)" /> {{ t('accounts.via') }}</label>
                  @if (ccOn()) {
                    <label class="st-field"><span>{{ t('accounts.viaUrl') }}</span><input class="st-input mono" [value]="ccUrl()" placeholder="https://cc-gateway.example.workers.dev" (input)="ccUrl.set($any($event.target).value)" /></label>
                    <label class="st-field"><span>{{ t('accounts.viaToken') }}</span><input class="st-input mono" type="password" autocomplete="off" [value]="ccToken()" (input)="ccToken.set($any($event.target).value)" /></label>
                  }
                </div>
              </details>
            }
          }
        }
        @if (error() && !(step() === 'connect' && kind() === 'subscription')) { <p class="ac-error" role="alert">{{ error() }}</p> }
        <div class="ac-stepfoot">
          @if (step() === 'choose') {
            <button type="button" class="btn" (click)="close()">{{ t('common.cancel') }}</button>
          } @else {
            <button type="button" class="btn" [disabled]="busy()" (click)="back()">{{ t('accounts.back') }}</button>
          }
          @if (step() === 'connect' && kind() === 'subscription' && (login() === 'timeout' || login() === 'failed')) {
            <button type="button" class="btn ghost" (click)="discard()">{{ t('accounts.discard') }}</button>
          }
          <button type="submit" class="btn ac-save" [class.cn-dark]="canNext()" [disabled]="busy() || !canNext()">{{ primaryLabel() }}</button>
        </div>
      </form>
    </div>
    } @else {
    <div class="ac-backdrop" (click)="close()">
      <form class="ac-dialog" [class.wide]="step() === 'connect' && kind() === 'gateway' && mode() === 'paste'" role="dialog" aria-modal="true" aria-labelledby="ac-title"
        (click)="$event.stopPropagation()" (keydown.escape)="close()" (submit)="$event.preventDefault(); primary()">
        <header class="ac-dhead">
          @if (canBack()) {
            <button type="button" class="icon-btn" [attr.aria-label]="t('accounts.back')" (click)="back()"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg></button>
          }
          <h3 id="ac-title">{{ title() }}</h3>
          <button type="button" class="icon-btn" [attr.aria-label]="t('common.close')" (click)="close()"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg></button>
        </header>
        @if (!account()) {
          <ol class="ac-prog" [attr.aria-label]="t('accounts.progress')">
            @for (s of stepList; track s.id; let i = $index) {
              <li [class.cur]="step() === s.id" [class.done]="stepIndex() > i"><b>{{ stepIndex() > i ? '' : i + 1 }}</b>{{ t(s.label) }}</li>
            }
          </ol>
        }

        <div class="ac-body">
          @switch (step()) {
            @case ('choose') {
              <div class="st-field"><span>{{ t('accounts.forAgent') }}</span>
                <div class="ac-agents" role="group" [attr.aria-label]="t('accounts.forAgent')">
                  @for (a of agents; track a) {
                    <button type="button" [attr.aria-pressed]="agentPick() === a" (click)="pickAgent(a)"><tg-agent-avatar [agent]="a" [size]="18" />{{ meta[a].name }}</button>
                  }
                </div>
              </div>
              <div class="st-field"><span>{{ t('accounts.howConnect') }}</span>
                <div class="ac-choices" role="radiogroup" [attr.aria-label]="t('accounts.howConnect')">
                  @for (k of kinds(); track k) {
                    <button type="button" class="st-choice ac-kind" role="radio" [attr.aria-checked]="kind() === k" (click)="kind.set(k)">
                      <span class="st-radio"></span>
                      <span><strong>{{ t(kindKey(k)) }}</strong><small>{{ t(kindLeadKey(k)) }}</small></span>
                      <span class="need">{{ t(needKey(k)) }}</span>
                    </button>
                  }
                </div>
              </div>
            }

            @case ('connect') {
              @switch (kind()) {
                @case ('subscription') {
                  @if (login() === 'timeout' || login() === 'failed') {
                    <ol class="ac-track">
                      <li><span class="ac-dot ok" aria-hidden="true"></span><span><strong>{{ t('accounts.trackDir') }}</strong></span></li>
                      <li><span class="ac-dot ok" aria-hidden="true"></span><span><strong>{{ t('accounts.trackBrowser') }}</strong></span></li>
                      <li><span class="ac-dot bad" aria-hidden="true"></span><span><strong>{{ login() === 'timeout' ? t('accounts.trackTimeout') : t('accounts.trackFailed') }}</strong><small>{{ error() ?? t('accounts.trackTimeoutLead') }}</small></span></li>
                    </ol>
                    <div class="st-callout bad"><span>{{ t('accounts.loginHint') }}</span><span class="spacer"></span><button type="button" class="btn sm" (click)="openNetwork()">{{ t('accounts.openNetwork') }}</button></div>
                  } @else {
                    <ol class="ac-track">
                      <li><span class="ac-dot" [class.ok]="!!draftId()" aria-hidden="true"></span><span><strong>{{ t('accounts.trackDir') }}</strong>@if (draftId(); as id) { <small class="mono">accounts/{{ id.slice(0, 6) }}…/</small> }</span></li>
                      <li><span class="ac-dot" [class.ok]="termOpen()" aria-hidden="true"></span><span><strong>{{ t('accounts.trackBrowser') }}</strong><small>{{ t('accounts.trackBrowserLead') }}</small></span>
                        <button type="button" class="btn sm" [disabled]="!draftId()" (click)="restartLogin()">{{ t('accounts.reopen') }}</button></li>
                      <li>@if (login() === 'done') { <span class="ac-dot ok" aria-hidden="true"></span> } @else { <span class="spin" aria-hidden="true"></span> }
                        <span><strong>{{ login() === 'done' ? t('accounts.loginDone', { email: doneEmail() }) : t('accounts.trackWait') }}</strong><small>{{ t('accounts.trackWaitLead') }}</small></span>
                        <span class="mono dim">{{ elapsed() }}</span></li>
                    </ol>
                    @if (output()) { <details class="ac-details"><summary>{{ t('accounts.cliDetails') }}</summary><pre class="mono">{{ output() }}</pre></details> }
                    @if (deviceCode(); as code) { <div class="st-callout"><span>{{ t('accounts.browser.code') }} <b class="mono ac-code">{{ code }}</b></span></div> }
                    <div class="st-callout"><span>{{ t('accounts.loginNote', { agent: meta[agentPick()].name }) }}</span></div>
                  }
                  @if (login() !== 'done') { <tg-login-browser [agent]="agentPick()" [state]="browserState()" (changed)="browserState.set($event)" /> }
                }
                @case ('apiKey') {
                  <label class="st-field"><span>{{ t('accounts.apiKey') }}</span>
                    <input class="st-input mono" type="password" autocomplete="off" [value]="apiKey()" [placeholder]="account() ? t('accounts.keepSecret') : (agentPick() === 'codex' ? 'sk-…' : 'sk-ant-…')" (input)="apiKey.set($any($event.target).value)" />
                    <span class="hint">{{ t('accounts.keyKept') }}</span>
                  </label>
                }
                @case ('gateway') {
                  @if (mode() === 'form') {
                    <label class="st-field"><span>{{ t('accounts.gatewayUrl') }}</span>
                      <input class="st-input mono" [class.bad]="gwState() === 'error'" [value]="gwUrl()" placeholder="https://tg-gateway.example.workers.dev" (input)="gwUrl.set($any($event.target).value)" (change)="checkGateway()" />
                    </label>
                    <label class="st-field"><span>{{ t('accounts.gatewayKey') }}</span>
                      <input class="st-input mono" type="password" autocomplete="off" [value]="gwKey()" [placeholder]="account() ? t('accounts.keepSecret') : ''" (input)="gwKey.set($any($event.target).value)" (change)="checkGateway()" />
                      <span class="hint">{{ t('accounts.keyKept') }}</span>
                    </label>
                    @switch (gwState()) {
                      @case ('checking') { <div class="st-callout"><span class="spin" aria-hidden="true"></span><span>{{ t('accounts.gwChecking') }}</span></div> }
                      @case ('ok') { <div class="st-callout"><span class="st-status ok">{{ t('accounts.modelsCount', { n: models().length }) }}</span></div> }
                      @case ('error') { <div class="st-callout bad"><span>{{ error() }}</span><span class="spacer"></span><button type="button" class="btn sm" (click)="checkGateway()">{{ t('accounts.test') }}</button></div> }
                    }
                    @if (groups().length) {
                      <div class="ac-mgroups">
                        @for (g of groups(); track g.route) {
                          <div class="ac-mgroup"><h5>{{ routeLabel(g.route) }}</h5>@for (m of g.models; track m.id) { <div class="mono">{{ m.id }}</div> }</div>
                        }
                      </div>
                      <label class="st-field"><span>{{ t('accounts.defaultModel') }}</span>
                        <select class="st-input" [value]="gwModel()" (change)="gwModel.set($any($event.target).value)">
                          <option value="">{{ t('accounts.modelAuto') }}</option>
                          @for (m of models(); track m.id) { <option [value]="m.id" [selected]="m.id === gwModel()">{{ m.id }}</option> }
                        </select>
                        <span class="hint">{{ t('accounts.modelLater') }}</span>
                      </label>
                    }
                    <p class="ac-alt">{{ t('accounts.havePaste') }} <button type="button" class="btn link" (click)="mode.set('paste')">{{ t('accounts.pasteInstead') }}</button></p>
                  } @else {
                    <div class="ac-paste">
                      <div class="ac-paste-in">
                        <label class="st-field"><span>{{ t('accounts.pasteLabel') }}</span><textarea class="mono" rows="14" spellcheck="false" [value]="pasted()" (input)="paste($any($event.target).value)"></textarea></label>
                        <p class="dim ac-hint">{{ t('accounts.pasteHint') }}</p>
                        @if (agentPick() === 'claude') { <button type="button" class="btn sm" (click)="importSettings()">{{ t('accounts.importSettings') }}</button> }
                      </div>
                      <div class="ac-paste-out">
                        @if (parsed().error; as e) { <p class="ac-error" role="alert">{{ t(e.message, { line: e.line }) }}</p> }
                        @else if (rows().length) {
                          <p class="ac-sum">{{ t('accounts.sum', { n: rows().length, secret: secretCount(), skip: skipCount() }) }}</p>
                          <div class="ac-table-wrap"><table class="ac-table">
                            <thead><tr><th>{{ t('accounts.colKey') }}</th><th>{{ t('accounts.colValue') }}</th><th>{{ t('accounts.colWhere') }}</th></tr></thead>
                            <tbody>
                              @for (r of rows(); track r.key; let i = $index) {
                                <tr [class.skip]="!!r.skipped">
                                  <td class="mono ac-key">{{ r.key }}</td>
                                  <td><span class="ac-val mono" [class.sec]="r.secret">{{ r.secret ? mask(r.value) : r.value }}</span>
                                    @if (r.skipped) { <span class="ac-why">{{ t(skipKey(r)) }}</span> }</td>
                                  <td>
                                    @if (r.skipped) { <span class="ac-where" data-where="skip">{{ t('accounts.where.skip') }}</span> }
                                    @else { <button type="button" class="ac-where" [attr.data-where]="where(r)" [attr.aria-pressed]="r.secret" [title]="t('accounts.toggleSecret')" (click)="toggleSecret(i)">{{ t(whereKey(r)) }}</button> }
                                  </td>
                                </tr>
                              }
                            </tbody>
                          </table></div>
                          @if (skipCount()) { <div class="st-callout warn"><span>{{ t('accounts.skipNote', { n: skipCount() }) }}</span></div> }
                        }
                        <p class="dim ac-hint">{{ t('accounts.secretNote') }}</p>
                      </div>
                    </div>
                  }
                }
              }
            }

            @case ('name') {
              <div class="st-row lead ac-summary">
                <tg-agent-avatar class="st-logo" [agent]="agentPick()" [size]="24" />
                <div class="st-row-text"><h4>{{ summary() }}</h4><p>{{ t(kindKey(kind())) }}</p></div>
                <span class="st-status ok">{{ t('accounts.ready') }}</span>
              </div>
              <label class="st-field"><span>{{ t('accounts.name') }}</span>
                <input class="st-input" [value]="name()" [placeholder]="t('accounts.namePlaceholder')" maxlength="40" (input)="name.set($any($event.target).value)" required />
                <span class="hint">{{ t('accounts.nameHint') }}</span>
              </label>
              <div class="ac-inline">
                <div class="st-row-text"><h4>{{ t('accounts.useNow') }}</h4><p>{{ t('accounts.useNowLead') }}</p></div>
                <button type="button" class="st-switch" role="switch" [attr.aria-checked]="useNow()" [attr.aria-label]="t('accounts.useNow')" (click)="useNow.set(!useNow())"></button>
              </div>
              @if (agentPick() === 'claude' && kind() === 'subscription') {
                <details class="ac-details" [open]="ccOn()">
                  <summary>{{ t('accounts.advancedCc') }}</summary>
                  <div class="ac-details-body">
                    <label class="ac-check"><input type="checkbox" [checked]="ccOn()" (change)="ccOn.set($any($event.target).checked)" /> {{ t('accounts.via') }}</label>
                    @if (ccOn()) {
                      <label class="st-field"><span>{{ t('accounts.viaUrl') }}</span><input class="st-input mono" [value]="ccUrl()" placeholder="https://cc-gateway.example.workers.dev" (input)="ccUrl.set($any($event.target).value)" /></label>
                      <label class="st-field"><span>{{ t('accounts.viaToken') }}</span><input class="st-input mono" type="password" autocomplete="off" [value]="ccToken()" [placeholder]="account()?.viaGateway ? t('accounts.keepSecret') : ''" (input)="ccToken.set($any($event.target).value)" /></label>
                    }
                  </div>
                </details>
              }
            }
          }
          @if (error() && step() !== 'connect') { <p class="ac-error" role="alert">{{ error() }}</p> }
        </div>

        <footer class="ac-foot">
          @if (step() === 'connect' && kind() === 'subscription' && (login() === 'timeout' || login() === 'failed')) {
            <button type="button" class="btn ghost sm" (click)="discard()">{{ t('accounts.discard') }}</button>
          } @else if (step() === 'connect' && kind() === 'gateway' && mode() === 'paste') {
            <button type="button" class="btn ghost sm" (click)="mode.set('form')">{{ t('accounts.formInstead') }}</button>
          }
          <span class="spacer"></span>
          <button type="button" class="btn sm" (click)="close()">{{ t('common.cancel') }}</button>
          <button type="submit" class="btn primary sm ac-save" [disabled]="busy() || !canNext()">{{ primaryLabel() }}</button>
        </footer>
      </form>
    </div>
    }
  `,
})
export class AccountDialog implements OnInit {
  protected readonly t = t;
  protected readonly meta = AGENT_META;
  protected readonly agents = ACCOUNT_AGENTS;
  private readonly accounts = inject(AccountsService);
  private readonly backend = inject(AgentBackend);
  private readonly ui = inject(UiService);
  private readonly destroy = inject(DestroyRef);
  readonly agent = input.required<AgentId>();
  /** null: a new account. */
  readonly account = input<Account | null>(null);
  /** Straight to the sign-in of an existing account. */
  readonly loginOnly = input(false);
  /** A new account of this kind skips the first step (Proxy › Thêm proxy › Gateway). */
  readonly startKind = input<AccountKind | null>(null);
  readonly closed = output<void>();

  readonly kind = signal<AccountKind>('subscription');
  readonly mode = signal<'form' | 'paste'>('form');
  readonly step = signal<Step>('choose');
  protected readonly agentPick = signal<AgentId>('claude');
  protected readonly name = signal('');
  protected readonly apiKey = signal('');
  protected readonly ccOn = signal(false);
  protected readonly ccUrl = signal('');
  protected readonly ccToken = signal('');
  protected readonly gwUrl = signal('');
  protected readonly gwKey = signal('');
  protected readonly gwModel = signal('');
  protected readonly gwState = signal<'idle' | 'checking' | 'ok' | 'error'>('idle');
  protected readonly models = signal<GatewayModel[]>([]);
  protected readonly pasted = signal('');
  protected readonly rows = signal<PastedItem[]>([]);
  protected readonly parsed = computed(() => parseConfigPaste(this.pasted()));
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly useNow = signal(true);
  /** The plan account saved for its sign-in (it needs its folder first). */
  protected readonly draftId = signal<string | null>(null);
  protected readonly login = signal<Login>('idle');
  protected readonly termOpen = signal(false);
  protected readonly output = signal('');
  protected readonly doneEmail = signal('');
  protected readonly plan = signal('');
  /** Where the sign-in page opens; changing it applies on the next Open again. */
  protected readonly browserState = signal<LoginBrowserState | null>(null);
  /** Codex opens only the default browser, so another one signs in with a device code. */
  protected readonly deviceAuth = computed(() => this.agentPick() === 'codex' && (this.browserState()?.settings.mode ?? 'default') !== 'default');
  /** The one-time code `codex login --device-auth` prints (e.g. ABCD-1234). */
  protected readonly deviceCode = computed(() => {
    if (!this.deviceAuth()) return null;
    return this.output().match(/^\s*([A-Z0-9]{4,6}-[A-Z0-9]{4,6})\s*$/m)?.[1] ?? null;
  });
  private readonly seconds = signal(0);
  private timer: ReturnType<typeof setInterval> | null = null;
  private termId: string | null = null;
  private offTerm: (() => void) | null = null;

  protected readonly stepList: { id: Step; label: I18nKey }[] = [
    { id: 'choose', label: 'accounts.stepChoose' }, { id: 'connect', label: 'accounts.stepConnect' }, { id: 'name', label: 'accounts.stepName' },
  ];
  /** New subscription and API key accounts follow board `AddAccount`; edits and gateways keep the full dialog. */
  protected readonly boardFlow = computed(() => !this.account() && this.kind() !== 'gateway');
  protected readonly options: { id: 'claude' | 'codex' | 'key'; agent: AgentId; label: I18nKey; lead: I18nKey }[] = [
    { id: 'claude', agent: 'claude', label: 'accounts.opt.claude', lead: 'accounts.optLead.claude' },
    { id: 'codex', agent: 'codex', label: 'accounts.opt.codex', lead: 'accounts.optLead.codex' },
    { id: 'key', agent: 'claude', label: 'accounts.opt.key', lead: 'accounts.optLead.key' },
  ];
  protected readonly option = computed(() => (this.kind() === 'apiKey' ? 'key' : this.agentPick() === 'codex' ? 'codex' : 'claude'));
  protected readonly loginCmd = computed(() => (this.agentPick() === 'codex' ? (this.deviceAuth() ? 'codex login --device-auth' : 'codex login') : 'claude auth login'));
  /** The last lines the sign-in printed, else "Opening browser…". */
  protected readonly termLines = computed(() => {
    const lines = this.output().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    return lines.length ? lines.slice(-3) : [t('accounts.termOpening')];
  });
  protected readonly termState = computed(() => {
    switch (this.login()) {
      case 'done': return t('accounts.termDone');
      case 'timeout': return t('accounts.trackTimeout');
      case 'failed': return t('accounts.trackFailed');
      default: return t('accounts.termWaiting');
    }
  });
  protected readonly stepTitle = computed(() => {
    if (this.step() === 'choose') return t('accounts.addAnAccount');
    if (this.step() === 'connect') return this.kind() === 'apiKey' ? t('accounts.keyTitle') : t('accounts.signInTo', { agent: this.agentPick() === 'codex' ? 'ChatGPT' : 'Claude' });
    return this.kind() === 'subscription' && this.doneEmail() ? t('accounts.signedInTitle') : t('accounts.nameTitle');
  });
  protected readonly stepIndex = computed(() => this.stepList.findIndex((s) => s.id === this.step()));
  protected readonly kinds = computed<AccountKind[]>(() => (this.agentPick() === 'claude' ? ['subscription', 'apiKey', 'gateway'] : ['subscription', 'apiKey']));
  protected readonly title = computed(() => {
    const a = this.account();
    if (a) return t('accounts.editTitle', { name: a.name });
    if (this.step() === 'choose') return t('accounts.addTitleShort');
    if (this.step() === 'name') return t('accounts.nameTitle');
    return t(`accounts.connectTitle.${this.kind()}` as I18nKey, { agent: AGENT_META[this.agentPick()].name });
  });
  protected readonly elapsed = computed(() => { const s = this.seconds(); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; });
  protected readonly kept = computed(() => this.rows().filter((r) => !r.skipped));
  protected readonly secretCount = computed(() => this.kept().filter((r) => r.secret).length);
  protected readonly skipCount = computed(() => this.rows().length - this.kept().length);
  protected readonly groups = computed(() => {
    const out: { route: string; models: GatewayModel[] }[] = [];
    for (const m of this.models()) {
      const g = out.find((x) => x.route === m.route);
      if (g) g.models.push(m); else out.push({ route: m.route, models: [m] });
    }
    return out;
  });
  protected readonly summary = computed(() => {
    if (this.kind() === 'subscription') return this.doneEmail() || this.name() || AGENT_META[this.agentPick()].name;
    if (this.kind() === 'gateway') return this.hostOf(this.gatewayUrl()) || t('accounts.kind.gateway');
    return t('accounts.kind.apiKey');
  });
  protected readonly canBack = computed(() => !this.account() && this.step() !== 'choose' && this.login() !== 'waiting');
  protected readonly canNext = computed(() => {
    switch (this.step()) {
      case 'choose': return true;
      case 'name': return !!this.name().trim() && (!this.ccOn() || !!this.ccUrl().trim());
      case 'connect':
        if (this.kind() === 'subscription') return this.login() === 'done' || this.login() === 'timeout' || this.login() === 'failed';
        if (this.kind() === 'apiKey') return !!this.apiKey().trim() || !!this.account();
        return this.mode() === 'paste' ? this.kept().some((r) => r.key === 'ANTHROPIC_BASE_URL') : !!this.gwUrl().trim();
    }
  });
  protected readonly primaryLabel = computed(() => {
    if (this.step() === 'name') return this.account() ? t('common.save') : t('accounts.addButton');
    if (this.step() === 'connect' && this.kind() === 'subscription' && (this.login() === 'timeout' || this.login() === 'failed')) return t('accounts.retry');
    if (this.step() === 'connect' && this.kind() === 'gateway' && this.mode() === 'paste') return t('accounts.checkNext');
    return this.boardFlow() ? t('accounts.continue') : t('accounts.next');
  });

  ngOnInit(): void {
    this.destroy.onDestroy(() => this.stopLogin());
    this.agentPick.set(this.agent());
    void this.backend.getLoginBrowser().then((s) => this.browserState.set(s), () => {});
    const a = this.account();
    if (!a) {
      const k = this.startKind();
      if (k) { this.kind.set(k); this.step.set('connect'); }
      return;
    }
    this.kind.set(a.kind);
    this.name.set(a.name);
    this.ccOn.set(!!a.viaGateway?.enabled);
    this.ccUrl.set(a.viaGateway?.url ?? '');
    const value = (key: string) => a.items.find((i) => i.key === key)?.value ?? '';
    this.gwUrl.set(value('ANTHROPIC_BASE_URL'));
    this.gwModel.set(value('ANTHROPIC_MODEL'));
    const known = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL'];
    if (a.kind === 'gateway' && a.items.some((i) => !known.includes(i.key))) {
      this.mode.set('paste');
      this.rows.set(a.items.map((i) => ({ key: i.key, value: i.value ?? '', target: i.target, secret: i.secret })));
    }
    if (this.loginOnly()) {
      this.draftId.set(a.id);
      this.step.set('connect');
      void this.startLogin(a.id);
    } else {
      this.step.set(a.kind === 'subscription' ? 'name' : 'connect');
    }
  }

  protected kindKey(k: AccountKind): I18nKey { return `accounts.kind.${k}` as I18nKey; }
  protected kindLeadKey(k: AccountKind): I18nKey { return `accounts.kindLead.${k}.${this.agentPick()}` as I18nKey; }
  protected needKey(k: AccountKind): I18nKey { return `accounts.need.${k}` as I18nKey; }
  protected routeLabel(route: string): string { return t(`accounts.route.${route}` as I18nKey); }
  protected where(r: PastedItem): string { return r.secret ? 'secret' : r.target; }
  protected whereKey(r: PastedItem): I18nKey { return `accounts.where.${this.where(r)}` as I18nKey; }
  protected skipKey(r: PastedItem): I18nKey { return `accounts.skip.${r.skipped}` as I18nKey; }
  protected mask(value: string): string { return value ? `••••••••${value.length > 8 ? ' ' + value.slice(-4) : ''}` : '••••••••'; }
  private hostOf(url: string): string { try { return new URL(url).host; } catch { return ''; } }
  private gatewayUrl(): string { return this.mode() === 'paste' ? (this.kept().find((r) => r.key === 'ANTHROPIC_BASE_URL')?.value ?? '') : this.gwUrl().trim(); }

  protected pickOption(id: 'claude' | 'codex' | 'key'): void {
    if (id === 'key') { this.kind.set('apiKey'); return; }
    this.kind.set('subscription');
    this.agentPick.set(id);
  }

  protected pickAgent(a: AgentId): void {
    this.agentPick.set(a);
    if (!this.kinds().includes(this.kind())) this.kind.set('subscription');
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

  /** Checks the gateway once both fields are filled (on change), and lists its models. */
  protected async checkGateway(): Promise<void> {
    if (!this.gwUrl().trim() || (!this.gwKey() && !this.account())) return;
    this.gwState.set('checking');
    this.error.set(null);
    try {
      const list = await this.backend.gatewayModels(this.gwUrl().trim(), this.gwKey() || null, this.account()?.id ?? null);
      this.models.set(list);
      this.gwState.set('ok');
    } catch (e) {
      this.error.set(errorText(e));
      this.gwState.set('error');
    }
  }

  protected openNetwork(): void {
    this.close();
    this.ui.openSettings('network');
  }

  protected back(): void {
    this.error.set(null);
    if (this.step() === 'name') { this.step.set('connect'); return; }
    if (this.step() === 'connect') { void this.dropDraft(); this.step.set('choose'); }
  }

  /** The footer's main button: the next step, a retry, or the save. */
  async primary(): Promise<void> {
    if (!this.canNext() || this.busy()) return;
    this.error.set(null);
    switch (this.step()) {
      case 'choose':
        this.step.set('connect');
        if (this.kind() === 'subscription') await this.beginPlan();
        return;
      case 'connect':
        if (this.kind() === 'subscription') {
          if (this.login() === 'done') this.toName();
          else await this.restartLogin();
          return;
        }
        if (this.kind() === 'gateway' && this.mode() === 'form' && this.gwState() !== 'ok' && this.gwKey()) await this.checkGateway();
        if (this.gwState() === 'error') return;
        this.toName();
        return;
      case 'name':
        await this.save();
    }
  }

  private toName(): void {
    if (!this.name().trim()) this.name.set(this.suggestName());
    this.step.set('name');
  }

  /** From the email or the gateway's host: nobody has to think of a name first. */
  private suggestName(): string {
    if (this.kind() === 'subscription' && this.doneEmail()) {
      const domain = this.doneEmail().split('@')[1] ?? '';
      return /gmail|outlook|icloud|yahoo|hotmail|proton/.test(domain) ? t('accounts.namePersonal') : t('accounts.nameWork');
    }
    if (this.kind() === 'gateway') return this.hostOf(this.gatewayUrl()).split('.')[0] || t('accounts.kind.gateway');
    return t('accounts.kind.apiKey');
  }

  /** A plan account is saved under a temporary name so its folder exists, then signs in. */
  private async beginPlan(): Promise<void> {
    if (this.draftId()) { await this.restartLogin(); return; }
    this.busy.set(true);
    try {
      const draft: Account = { id: '', agent: this.agentPick(), name: t('accounts.newAccount'), kind: 'subscription', items: [], viaGateway: null, createdAt: 0 };
      const saved = await this.accounts.save(draft, {});
      this.draftId.set(saved.id);
      await this.startLogin(saved.id);
    } catch (e) {
      this.error.set(errorText(e));
      this.login.set('failed');
    } finally {
      this.busy.set(false);
    }
  }

  protected async restartLogin(): Promise<void> {
    const id = this.draftId();
    if (!id) return;
    this.stopLogin();
    await this.startLogin(id);
  }

  private async startLogin(id: string): Promise<void> {
    this.login.set('waiting');
    this.seconds.set(0);
    this.output.set('');
    this.error.set(null);
    try {
      const term = await this.backend.startLogin(id, 80, 14);
      this.termId = term.id;
      this.termOpen.set(true);
      this.offTerm = await this.backend.onTerminalOutput((tid, data) => {
        if (tid === this.termId) this.output.update((o) => (o + data.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')).slice(-4000));
      });
    } catch (e) {
      this.error.set(errorText(e));
      this.login.set('failed');
      return;
    }
    this.timer = setInterval(async () => {
      this.seconds.update((s) => s + 1);
      if (this.seconds() % 2) return;
      if (this.seconds() >= LOGIN_TIMEOUT_S) { this.stopLogin(); this.login.set('timeout'); return; }
      const info = await this.backend.accountInfo(id).catch(() => null);
      if (info?.loggedIn) {
        this.stopLogin();
        this.doneEmail.set(info.email ?? '');
        this.plan.set(info.plan ?? '');
        this.login.set('done');
      }
    }, 1000);
  }

  private stopLogin(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.offTerm?.();
    this.offTerm = null;
    if (this.termId) void this.backend.terminalClose(this.termId).catch(() => {});
    this.termId = null;
  }

  /** Gives up on a new plan account: its folder and entry go. */
  protected async discard(): Promise<void> {
    await this.dropDraft();
    this.close();
  }

  private async dropDraft(): Promise<void> {
    this.stopLogin();
    this.login.set('idle');
    this.termOpen.set(false);
    const id = this.draftId();
    if (id && !this.account()) await this.accounts.remove(id).catch(() => {});
    this.draftId.set(null);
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
        if (this.agentPick() === 'claude' && (this.ccOn() || base?.viaGateway)) {
          viaGateway = { url: this.ccUrl().trim() || base?.viaGateway?.url || '', enabled: this.ccOn() };
          if (this.ccToken()) secrets['cc-token'] = this.ccToken();
        }
        break;
      case 'apiKey':
        if (this.agentPick() === 'claude') {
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
          if (this.gwKey()) secrets['ANTHROPIC_AUTH_TOKEN'] = this.gwKey();
        }
        break;
    }
    const id = base?.id ?? this.draftId() ?? '';
    const account: Account = { id, agent: this.agentPick(), name: this.name().trim(), kind: this.kind(), items, viaGateway, createdAt: base?.createdAt ?? 0 };
    return { account, secrets };
  }

  async save(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      const { account, secrets } = this.draft();
      const saved = await this.accounts.save(account, secrets);
      if (saved.kind === 'apiKey' && saved.agent === 'codex' && this.apiKey()) await this.backend.codexApiLogin(saved.id, this.apiKey());
      if (!this.account() && this.useNow()) await this.accounts.use(saved.agent, saved.id);
      this.draftId.set(null);
      this.closed.emit();
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  /** Closing mid-way drops a plan account that never signed in. */
  close(): void {
    if (!this.account() && this.draftId() && this.login() !== 'done') void this.dropDraft();
    else this.stopLogin();
    this.closed.emit();
  }
}
