import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { AgentBackend } from '../core/backend';
import { AgentId, McpServer, Place, ProjectSettings } from '../core/protocol';
import { AgentsService } from '../services/agents/agents.service';
import { AGENT_META } from '../services/agents/agent-meta';
import { ChatDefaultsService } from '../services/app/chat-defaults.service';
import { UiService } from '../services/app/ui.service';
import { ProjectStatusService, ScriptRun } from '../services/runs/project-status.service';
import { errorText } from '../shared/utils/errors';
import { fmtDate, fmtTime } from '../shared/utils/format';
import { IS_MAC } from '../shared/utils/keys';
import { t } from '../i18n/translate';

const SETUP_EXAMPLE = IS_MAC
  ? 'cp "$TG_ROOT_PATH/.env" . && npm install'
  : 'Copy-Item "$env:TG_ROOT_PATH\\.env" . ; npm install';

/** "✓ Last run 38s · Dec 2, 4:12 PM" / "✗ Last check failed · 1 test failed · fix sent to Claude". */
export function lastRunText(kind: 'setup' | 'check', r: ScriptRun | undefined): string | null {
  if (!r) return null;
  const when = `${fmtDate(r.at, { month: 'short', day: 'numeric' })}, ${fmtTime(r.at)}`;
  if (r.ok) return `✓ ${t(kind === 'setup' ? 'project.lastRun' : 'project.lastCheck', { secs: r.secs ?? 0 })} · ${when}`;
  const parts = [`✗ ${t(kind === 'setup' ? 'project.setupFailed' : 'project.checkFailed')}`];
  if (r.summary) parts.push(r.summary);
  if (r.fixedBy) parts.push(t('project.fixSent', { agent: AGENT_META[r.fixedBy].name.replace(/ (Code|CLI)$/, '') }));
  else parts.push(when);
  return parts.join(' · ');
}

/**
 * A project's page body (board `ProjectSettings`): the prepare script and the check after
 * each turn side by side, each with how it last went, then the defaults of a new chat here.
 * Saves as you go.
 */
@Component({
  selector: 'tg-project-settings',
  template: `
    <div class="hk-grid">
      <section class="hk-card" [attr.aria-label]="t('project.prepare')">
        <div class="hk-card-head"><b>{{ t('project.prepare') }}</b><span>{{ t('project.prepareWhen') }}</span></div>
        <label class="hk-lbl" for="hk-setup">{{ t('project.command') }}</label>
        <textarea id="hk-setup" class="st-input mono hk-area" rows="3" [placeholder]="setupExample" [title]="t('shell.setupHelpBefore') + 'TG_ROOT_PATH' + t('shell.setupHelpAfter')" [value]="value().setup"
          (input)="patch({ setup: $any($event.target).value }, true)" (blur)="flush()"></textarea>
        <span class="hk-help">{{ t('project.prepareHelp') }}</span>
        @if (setupLast(); as s) { <span class="mono hk-last" [attr.data-ok]="status()?.setup?.ok">{{ s }}</span> }
      </section>
      <section class="hk-card" [attr.aria-label]="t('shell.afterTurn')">
        <div class="hk-card-head">
          <b>{{ t('shell.afterTurn') }}</b>
          <button type="button" class="st-switch hk-push" role="switch" [attr.aria-checked]="value().checkOn" [attr.aria-label]="t('shell.afterTurn')" (click)="patch({ checkOn: !value().checkOn })"></button>
        </div>
        <label class="hk-lbl" for="hk-check">{{ t('project.command') }}</label>
        <textarea id="hk-check" class="st-input mono hk-area" rows="3" placeholder="npm test" [value]="value().check"
          (input)="patch({ check: $any($event.target).value }, true)" (blur)="flush()"></textarea>
        <label class="hk-fix">
          <input type="checkbox" [checked]="value().autoFix" (change)="patch({ autoFix: $any($event.target).checked })" />
          <span>{{ t('project.fixBefore') }}</span>
          <select class="hk-rounds" [attr.aria-label]="t('shell.maxFixRounds')" [value]="value().maxFixRounds" (change)="patch({ maxFixRounds: +$any($event.target).value })">
            @for (n of rounds; track n) { <option [value]="n" [selected]="value().maxFixRounds === n">{{ n }}</option> }
          </select>
          <span>{{ t('project.fixAfter') }}</span>
        </label>
        @if (checkLast(); as s) { <span class="mono hk-last" [attr.data-ok]="status()?.check?.ok">{{ s }}</span> }
      </section>
    </div>

    <section class="hk-defaults" [attr.aria-label]="t('project.defaults')">
      <div class="hk-defaults-head"><b>{{ t('project.defaults') }}</b><span>{{ t('project.defaultsLead') }}</span></div>
      <div class="hk-row">
        <span class="hk-row-text"><span>{{ t('project.dAgent') }}</span><span>{{ t('project.dAgentLead') }}</span></span>
        <select class="btn" [attr.aria-label]="t('project.dAgent')" (change)="setAgent($any($event.target).value)">
          <option value="" [selected]="!defaults().agent">{{ t('project.useGlobal') }}</option>
          @for (a of agents(); track a.id) { <option [value]="a.id" [selected]="defaults().agent === a.id">{{ a.label }}</option> }
        </select>
      </div>
      <div class="hk-row">
        <span class="hk-row-text"><span>{{ t('project.dPlace') }}</span><span>{{ t('project.dPlaceLead') }}</span></span>
        <select class="btn" [attr.aria-label]="t('project.dPlace')" (change)="setPlace($any($event.target).value)">
          <option value="" [selected]="!defaults().place">{{ t('project.useGlobalPlace', { place: placeName(chatDefaults.value().place) }) }}</option>
          <option value="direct" [selected]="defaults().place === 'direct'">{{ placeName('direct') }}</option>
          <option value="draft" [selected]="defaults().place === 'draft'">{{ placeName('draft') }}</option>
        </select>
      </div>
      <div class="hk-row">
        <span class="hk-row-text"><span>{{ t('project.dBase') }}</span><span>{{ t('project.dBaseLead') }}</span></span>
        <select class="btn" [attr.aria-label]="t('project.dBase')" (change)="chatDefaults.patchProject(root(), { base: $any($event.target).value || null })">
          <option value="" [selected]="!defaults().base">{{ t('project.currentBranch') }}</option>
          @for (b of branches(); track b) { <option [value]="b" [selected]="defaults().base === b">{{ b }}</option> }
        </select>
      </div>
      <div class="hk-row">
        <span class="hk-row-text"><span>{{ t('project.dMcp') }}</span><span>{{ t('project.dMcpLead') }}</span></span>
        <button type="button" class="btn" [title]="t('project.dMcpEdit')" (click)="ui.openSettings('connections')">{{ mcpText() }} ▾</button>
      </div>
    </section>

    <div class="hk-status" role="status">
      @if (error()) { <span class="error-text">{{ error() }}</span> }
      @else if (saved()) { <span class="ok-text">{{ t('common.saved') }}</span> }
    </div>
  `,
})
export class ProjectSettingsForm {
  private readonly backend = inject(AgentBackend);
  private readonly agentsService = inject(AgentsService);
  protected readonly chatDefaults = inject(ChatDefaultsService);
  protected readonly ui = inject(UiService);
  private readonly projectStatus = inject(ProjectStatusService);
  readonly root = input.required<string>();
  protected readonly setupExample = SETUP_EXAMPLE;
  protected readonly rounds = [1, 2, 3, 4, 5];
  protected readonly t = t;
  protected readonly value = signal<ProjectSettings>({ setup: '', check: '', autoFix: true, maxFixRounds: 2, checkOn: true });
  protected readonly saved = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly branches = signal<string[]>([]);
  private readonly mcp = signal<McpServer[]>([]);
  private loaded = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  protected readonly status = computed(() => this.projectStatus.status()[this.root()]);
  protected readonly setupLast = computed(() => lastRunText('setup', this.status()?.setup));
  protected readonly checkLast = computed(() => lastRunText('check', this.status()?.check));
  protected readonly defaults = computed(() => this.chatDefaults.forProject(this.root()));
  protected readonly agents = computed(() => this.agentsService.agents().filter((a) => a.path).map((a) => {
    const model = this.agentsService.modelLabel(a.id);
    const name = AGENT_META[a.id].name.replace(/ (Code|CLI)$/, '');
    return { id: a.id, label: model ? `${name} · ${model}` : name };
  }));
  /** Servers handed to chats here: on, and for every project or this one. */
  protected readonly mcpText = computed(() => {
    const names = this.mcp().filter((s) => s.enabled && (!s.projects.length || s.projects.includes(this.root()))).map((s) => s.name);
    return names.length ? names.join(', ') : t('project.noMcp');
  });

  constructor() {
    effect(() => {
      const root = this.root();
      untracked(() => {
        this.loaded = false;
        this.backend.projectSettings(root)
          .then((s) => { if (root === this.root()) { this.value.set({ ...s, checkOn: s.checkOn !== false }); this.loaded = true; } })
          .catch((e) => this.error.set(errorText(e)));
        this.backend.listBranches(root).then((b) => root === this.root() && this.branches.set(b), () => this.branches.set([]));
      });
    });
    this.backend.listMcpServers().then((s) => this.mcp.set(s), () => {});
    inject(DestroyRef).onDestroy(() => this.flush());
  }

  protected placeName(p: Place): string {
    return t(p === 'draft' ? 'settings.placeDraft' : 'settings.placeDirect');
  }

  protected setAgent(id: string): void {
    this.chatDefaults.patchProject(this.root(), { agent: (id || null) as AgentId | null });
  }

  protected setPlace(p: string): void {
    this.chatDefaults.patchProject(this.root(), { place: p === 'direct' || p === 'draft' ? p : null });
  }

  /** Typing waits a moment before saving; a switch or a pick saves at once. */
  protected patch(p: Partial<ProjectSettings>, typing = false): void {
    this.value.update((v) => ({ ...v, ...p }));
    this.saved.set(false);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), typing ? 700 : 0);
  }

  protected flush(): void {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
    void this.save();
  }

  private async save(): Promise<void> {
    if (!this.loaded) return;
    const v = this.value();
    const rounds = Number.isFinite(v.maxFixRounds) ? Math.min(5, Math.max(1, Math.round(v.maxFixRounds))) : 2;
    const settings = { ...v, maxFixRounds: rounds };
    this.error.set(null);
    try {
      await this.backend.setProjectSettings(this.root(), settings);
      this.saved.set(true);
    } catch (e) {
      this.error.set(errorText(e));
    }
  }
}
