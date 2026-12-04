import { EmptyState } from '../../shared/ui/empty-state';
import { UiService } from '../../services/app/ui.service';
import { Component, HostListener, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { AgentId, FileDiff, OwnChange, SyncStatus } from '../../core/protocol';
import { AgentBackend } from '../../core/backend';
import { ConfirmItem, ConfirmService } from '../../services/app/confirm.service';
import { AGENT_META } from '../../services/agents/agent-meta';
import { RunsService } from '../../services/runs/runs.service';
import { WorkspaceService } from '../../services/workspace.service';
import { AgentAvatar } from '../../shared/ui/agent-avatar';
import { errorText } from '../../shared/utils/errors';
import { I18nKey, t } from '../../i18n/translate';

/**
 * A run's changes as git sees them, like an editor's Source Control view: commit or revert
 * whole files, no step per hunk. A direct run's changes are already in the user's folder;
 * a draft's are applied to the folder in one go first.
 */
type Kind = 'modified' | 'added' | 'deleted' | 'renamed';
interface Row { path: string; status: string; own: boolean; file: FileDiff | null }
const KINDS: { kind: Kind; label: I18nKey }[] = [
  { kind: 'modified', label: 'code.chg.groupModified' }, { kind: 'added', label: 'code.chg.groupAdded' },
  { kind: 'deleted', label: 'code.chg.groupDeleted' }, { kind: 'renamed', label: 'code.chg.groupRenamed' },
];
/** Git's letter (`?` untracked) as a kind of change. */
function kindOf(status: string): Kind {
  const s = status.trim().charAt(0);
  return s === 'A' || s === '?' ? 'added' : s === 'D' ? 'deleted' : s === 'R' || s === 'C' ? 'renamed' : 'modified';
}

@Component({
  selector: 'tg-diff-viewer',
  imports: [AgentAvatar, EmptyState],
  template: `
    <div class="review" [style.--agent]="color()">
      <div class="rv-top">
      <div class="review-bar">
        @if (direct() === true && files().length + own().length) {
          <span class="rv-sel">
            <input type="checkbox" [checked]="allPicked()" [indeterminate]="somePicked()" (change)="pickAll(!allPicked())" [attr.aria-label]="t('code.chg.selectAll')" />
            {{ t('code.chg.selected', { n: commitPaths().length, total: files().length + own().length }) }}
          </span>
          <span class="rv-picks">
            <button class="btn sm" [disabled]="allPicked()" (click)="pickAll(true)">{{ t('code.chg.selectAll') }}</button>
            <button class="btn ghost sm" [disabled]="!commitPaths().length" (click)="pickAll(false)">{{ t('code.chg.selectNone') }}</button>
          </span>
          <span class="rv-rule" aria-hidden="true"></span>
        }
        <span class="dim rv-sum">{{ summary() }}</span>
        <span class="rv-tools">
          <button class="rv-ib" [disabled]="busy()" (click)="load()" [attr.aria-label]="t('code.chg.reload')" [title]="t('code.chg.reload')">
            <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>
          </button>
          @if (direct() === true && files().length) {
            <button class="rv-ib rv-danger" [disabled]="busy() || running()" (click)="askRevertAll($event)" [attr.aria-label]="t('code.chg.revertAll')" [title]="t('code.chg.revertAll')">
              <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>
            </button>
          }
          @if (direct() === false && !running()) {
            <button class="btn ghost sm" [disabled]="busy()" (click)="askDiscard($event)">{{ t('code.chg.discard') }}</button>
            @if (files().length) {
              <button class="btn primary sm" [disabled]="busy()" (click)="apply()">{{ t('code.chg.apply') }}</button>
            }
          }
        </span>
      </div>
      @if (running()) { <p class="dim chg-note" role="status">{{ t('code.chg.agentEditing', { agent: agentName() }) }}</p> }
      @if (error()) { <p class="error-text" role="alert">{{ error() }}</p> }
      @if (committed()) { <p class="ok-text" role="status">{{ t('code.chg.committed', { hash: committed()! }) }}</p> }
      @if (applied().length) { <p class="ok-text" role="status">{{ t('code.chg.applied', { n: applied().length }) }}</p> }

      @if (workspace.plainFolder() && files().length) {
        <p class="dim chg-note">{{ t('code.chg.noGit') }}</p>
      } @else if (commitPaths().length || (direct() === true && (files().length || own().length))) {
        <section class="commit-box" aria-label="Commit">
          <div class="rv-msg-head">
            <label class="st-lbl" for="rv-msg">{{ t('code.chg.message') }}</label>
            <button type="button" class="btn ghost sm rv-gen" [disabled]="busy() || running() || generating() || !commitPaths().length" (click)="generate()" [title]="t('code.chg.generateHint', { agent: writerName() })">
              <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/></svg>
              {{ generating() ? t('code.chg.generating') : t('code.chg.generate') }}
            </button>
            <span class="rv-writer">
              <button type="button" class="btn ghost sm rv-writer-btn" aria-haspopup="menu" [attr.aria-expanded]="writerOpen()" [disabled]="generating()"
                [attr.aria-label]="t('code.chg.writerPick', { agent: writerName() })" [title]="t('code.chg.writerPick', { agent: writerName() })" (click)="writerOpen.set(!writerOpen())">
                <tg-agent-avatar [agent]="writer()" [size]="14" />
                <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
              </button>
              @if (writerOpen()) {
                <div class="rv-writer-menu" role="menu" [attr.aria-label]="t('code.chg.writerTitle')">
                  <span class="rv-writer-lbl">{{ t('code.chg.writerTitle') }}</span>
                  @for (a of writers; track a) {
                    <button type="button" role="menuitemradio" class="rv-writer-item" [attr.aria-checked]="writer() === a" (click)="pickWriter(a)">
                      <tg-agent-avatar [agent]="a" [size]="16" />
                      <span>{{ meta[a].name }}</span>
                      @if (a === agent()) { <small>{{ t('code.chg.writerOwn') }}</small> }
                    </button>
                  }
                  <span class="rv-writer-note">{{ t('code.chg.writerNote') }}</span>
                </div>
              }
            </span>
          </div>
          <textarea id="rv-msg" class="mono" rows="3" [value]="message()" [disabled]="generating()" (input)="edited.set($any($event.target).value)"></textarea>
          <span class="rv-hint">{{ t('code.chg.onlyPicked') }}</span>
          <button class="btn primary rv-commit" [disabled]="busy() || running() || !commitPaths().length || !message().trim()" (click)="commit()">
            <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.5"/><path d="M3 12h5.5M15.5 12H21"/></svg>
            {{ t('code.chg.commitFiles', { n: commitPaths().length }) }}
          </button>
        </section>
      }

      </div>
      @for (g of groups(); track g.kind) {
        <section class="chg-group" [attr.aria-label]="t(g.label)">
          <button type="button" class="chg-group-head" [attr.aria-expanded]="!collapsed().has(g.kind)" (click)="fold(g.kind)">
            <svg class="ic chg-caret" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
            <span class="st-lbl">{{ t(g.label) }} · {{ g.rows.length }}</span>
          </button>
          @if (!collapsed().has(g.kind)) {
          @for (row of g.rows; track row.path) {
            <div class="chg-row" [class.on]="picked().has(row.path)">
              @if (direct() === true || row.own) {
                <input type="checkbox" [checked]="picked().has(row.path)" (change)="toggle(row.path)" [attr.aria-label]="t('code.chg.pick', { path: row.path })" />
              }
              <span class="file-status" [attr.data-status]="row.status" [attr.title]="statusLabel(row.status)">{{ row.status }}</span>
              <button class="chg-path" (click)="row.own ? workspace.openSource(row.path) : openFile(row.path)" [title]="row.path">
                <span class="chg-name">{{ base(row.path) }}</span>
                @if (dir(row.path)) { <span class="chg-dir dim">{{ dir(row.path) }}</span> }
              </button>
              @if (row.file; as f) {
                <tg-agent-avatar [agent]="agent()" [size]="14" />
                @if (f.binary) { <span class="hunk-count dim">{{ t('code.chg.binary') }}</span> }
                @else { <span class="hunk-count"><span class="plus">+{{ count(f, '+') }}</span>@if (count(f, '-')) { <span class="minus">−{{ count(f, '-') }}</span>}</span> }
                @if (confirmingRevert() === f.path) {
                  <button class="btn danger sm" [disabled]="busy() || running()" (click)="revert([f.path])" (blur)="confirmingRevert.set(null)"
                    [attr.aria-label]="t('code.chg.confirmRevertFile', { path: f.path })">{{ t('code.chg.revertAsk') }}</button>
                } @else {
                  <button class="rv-ib sm" [disabled]="busy() || running()" (click)="confirmingRevert.set(f.path)"
                    [title]="direct() === false ? t('code.chg.dropDraftFile') : t('code.chg.revertFileHint')"
                    [attr.aria-label]="t('code.chg.revertFile', { path: f.path })">
                    <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>
                  </button>
                }
              } @else {
                <span class="chg-own" [title]="t('code.chg.ownEdits')">{{ t('code.chg.youTag') }}</span>
              }
            </div>
          }
          }
        </section>
      }

      @if (empty()) {
        <tg-empty-state pose="love" [title]="t('code.chg.emptyTitle')" [desc]="t('code.chg.emptyDesc')">
          <button class="btn sm" (click)="ui.sideOpen.set(false)">{{ t('code.chg.backToChat') }}</button>
        </tg-empty-state>
      }
      <span class="spacer"></span>
      @if (sync(); as s) {
        <section class="sc-sync" [attr.aria-label]="t('code.chg.syncLabel')">
          <div class="sc-line">
            <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M18 9c0 5-6 4-12 8"/></svg>
            <b class="sc-branch mono ellipsis">{{ s.branch ?? t('code.chg.detached') }}</b>
            @if (s.remote) {
              <span class="dim ellipsis">{{ s.upstream ? '→ ' + s.upstream : t('code.chg.notPushed', { remote: s.remote }) }}</span>
              <span class="mono sc-ab">↑{{ s.ahead }} ↓{{ s.behind }}</span>
            } @else {
              <span class="dim">{{ t('code.chg.noRemote') }}</span>
            }
          </div>
          @if ((s.remote && s.branch) || s.prUrl || (canPr() && !prOpen())) {
            <div class="sc-btns">
              @if (s.remote && s.branch) {
                <button class="btn" [disabled]="busy() || running() || (s.ahead === 0 && !!s.upstream)" (click)="push()"
                  [title]="s.upstream ? t('code.chg.pushTo', { upstream: s.upstream }) : t('code.chg.pushFirst', { remote: s.remote })">
                  <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>Push</button>
              }
              @if (s.prUrl) {
                <button class="btn" (click)="open(s.prUrl)" [title]="s.prUrl">{{ t('code.chg.openPr') }}</button>
              } @else if (canPr() && !prOpen()) {
                <button class="btn" [disabled]="busy() || running()" (click)="startPr()">{{ t('code.chg.createPr') }}</button>
              }
            </div>
          }
        </section>
        @if (prOpen()) {
          <section class="sc-pr" [attr.aria-label]="t('code.chg.createPr')">
            <b class="sc-pr-title">{{ t('code.chg.prHead') }}</b>
            <input class="sc-in" [value]="prTitle()" (input)="prTitle.set($any($event.target).value)" [attr.aria-label]="t('code.chg.prTitle')" [placeholder]="t('code.chg.prTitle')" />
            <textarea class="sc-in" rows="3" [value]="prBody()" (input)="prBody.set($any($event.target).value)" [attr.aria-label]="t('code.chg.prBody')" [placeholder]="t('code.chg.prBody')"></textarea>
            <span class="sc-pr-hint">{{ t('code.chg.prPushFirst') }}</span>
            <div class="sc-pr-row">
              @if (s.branch && s.defaultBranch) { <span class="mono sc-pr-chip ellipsis">{{ s.branch }} → {{ s.defaultBranch }}</span> }
              <span class="spacer"></span>
              <button class="btn ghost sm" [disabled]="busy()" (click)="prOpen.set(false)">{{ t('common.cancel') }}</button>
              <button class="btn primary sm" [disabled]="busy() || running() || !prTitle().trim()" (click)="createPr()">{{ t('code.chg.createPr') }}</button>
            </div>
          </section>
        }
      }
    </div>
  `,
})
export class DiffViewer {
  private readonly runs = inject(RunsService);
  private readonly backend = inject(AgentBackend);
  private readonly confirm = inject(ConfirmService);
  protected readonly workspace = inject(WorkspaceService);
  protected readonly ui = inject(UiService);
  readonly runId = input.required<string>();
  readonly agent = input.required<AgentId>();
  readonly running = input(false);
  readonly suggestion = input('');

  protected readonly files = signal<FileDiff[]>([]);
  protected readonly own = signal<OwnChange[]>([]);
  /** Null until the core says where the run works. */
  protected readonly direct = signal<boolean | null>(null);
  /** Files that go into the commit. */
  protected readonly picked = signal<Set<string>>(new Set());
  /** Files the user ticked or unticked, so a reload keeps their choice. */
  private readonly touched = new Set<string>();
  /** A draft's files once applied to the folder: what its commit takes. */
  protected readonly applied = computed(() => this.workspace.applied()[this.runId()] ?? []);
  protected readonly busy = signal(false);
  protected readonly loaded = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly committed = signal<string | null>(null);
  /** Nothing to review (board `States`, "No changes"): loaded, idle, and nothing just applied or committed. */
  protected readonly empty = computed(() => this.loaded() && !this.running() && !this.files().length && !this.own().length
    && !this.applied().length && !this.committed() && !this.error());
  protected readonly edited = signal<string | null>(null);
  /** The file whose revert waits for a second click: it throws the agent's work on that file away. */
  protected readonly confirmingRevert = signal<string | null>(null);
  protected readonly message = computed(() => this.edited() ?? this.suggestion());
  protected readonly generating = signal(false);
  /**
   * Who writes the message: the conversation's agent unless another is picked in the menu.
   * Claude and Codex run read-only one-shots; Gemini and Kiro a short ACP session with every
   * tool permission refused (`ask_read_only`), so none of them changes a file.
   */
  protected readonly chosenWriter = signal<AgentId | null>(null);
  protected readonly writer = computed<AgentId>(() => this.chosenWriter() ?? this.agent());
  protected readonly writerOpen = signal(false);
  protected readonly writers: AgentId[] = ['claude', 'codex', 'gemini', 'kiro'];
  protected readonly meta = AGENT_META;
  protected readonly writerName = computed(() => AGENT_META[this.writer()].name);
  /** Push and PR always work on the project folder, also for a draft (applied there first). */
  private readonly root = computed(() => this.runs.runs().find((r) => r.id === this.runId())?.project || this.workspace.project()?.root || null);
  protected readonly sync = signal<SyncStatus | null>(null);
  protected readonly prOpen = signal(false);
  protected readonly prTitle = signal('');
  protected readonly prBody = signal('');
  /** The last commit made here: what a PR is about by default. */
  private lastCommit: string | null = null;
  protected readonly canPr = computed(() => {
    const s = this.sync();
    return !!s && s.gh && s.github && !!s.branch && !!s.defaultBranch && s.branch !== s.defaultBranch && !s.prUrl;
  });
  protected readonly color = computed(() => AGENT_META[this.agent()].color);
  protected readonly agentName = computed(() => AGENT_META[this.agent()].name);
  protected readonly t = t;
  protected statusLabel(status: string): string {
    return status === 'M' ? t('code.chg.statusM') : status === 'A' ? t('code.chg.statusA') : status === 'D' ? t('code.chg.statusD') : status;
  }
  protected readonly paths = computed(() => this.files().map((f) => f.path));
  /** Files by kind of change (board `Review`), the agent's and the user's together. */
  protected readonly groups = computed(() => {
    const rows: Row[] = [
      ...this.files().map((f) => ({ path: f.path, status: f.status, own: false, file: f })),
      ...this.own().map((f) => ({ path: f.path, status: f.status, own: true, file: null })),
    ];
    return KINDS.map((k) => ({ kind: k.kind, label: k.label, rows: rows.filter((r) => kindOf(r.status) === k.kind) })).filter((g) => g.rows.length);
  });
  /** Groups the user folded. */
  protected readonly collapsed = signal<Set<string>>(new Set());
  protected fold(kind: string): void {
    this.collapsed.update((s) => { const next = new Set(s); if (next.has(kind)) next.delete(kind); else next.add(kind); return next; });
  }
  protected readonly commitPaths = computed(() => {
    if (this.direct() === false) return this.applied();
    const picked = this.picked();
    return [...this.files().map((f) => f.path), ...this.own().map((f) => f.path)].filter((p) => picked.has(p));
  });
  private readonly allPaths = computed(() => [...this.files().map((f) => f.path), ...this.own().map((f) => f.path)]);
  protected readonly allPicked = computed(() => this.allPaths().length > 0 && this.commitPaths().length === this.allPaths().length);
  protected readonly somePicked = computed(() => this.commitPaths().length > 0 && !this.allPicked());
  protected readonly summary = computed(() => {
    if (!this.loaded()) return t('common.loading');
    const files = this.files();
    if (!files.length) return this.running() ? t('code.chg.noneYet') : t('code.chg.noneLeft');
    const added = files.reduce((n, f) => n + this.count(f, '+'), 0);
    const removed = files.reduce((n, f) => n + this.count(f, '-'), 0);
    return t('code.chg.summary', { n: files.length, added, removed });
  });

  constructor() {
    // Reload for a different run, and once more when the agent finishes.
    effect(() => {
      const id = this.runId();
      this.running();
      untracked(() => {
        if (id !== this.loadedFor) {
          this.loadedFor = id;
          this.touched.clear();
          this.edited.set(null);
          this.committed.set(null);
        }
        void this.load();
      });
    });
    // The agent wrote a file (the workbench reloads its diff as edits land), or the tab came
    // into view: read again, so the list never waits for a manual reload.
    effect(() => {
      this.workspace.diffs()[this.runId()];
      untracked(() => { if (this.loaded()) this.soon(); });
    });
    effect(() => {
      const visible = this.ui.panelTab() === 'changes' && this.ui.sideOpen();
      untracked(() => { if (visible && this.loaded()) this.soon(); });
    });
  }
  private reloadTimer: ReturnType<typeof setTimeout> | null = null;
  /** One reload for a burst of signals (several edits, focus right after an edit). */
  private soon(): void {
    if (this.reloadTimer) clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => { this.reloadTimer = null; if (!this.busy()) void this.load(); }, 150);
  }
  /** Back from another app (an editor, a terminal): files may have changed there. */
  @HostListener('window:focus')
  protected onFocus(): void {
    if (this.loaded()) this.soon();
  }
  private loadedFor: string | null = null;

  protected count(f: FileDiff, sign: '+' | '-'): number {
    return f.hunks.reduce((n, h) => n + (sign === '+' ? h.added : h.removed), 0);
  }

  protected base(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1);
  }

  protected dir(path: string): string {
    const i = path.lastIndexOf('/');
    return i < 0 ? '' : path.slice(0, i);
  }

  protected toggle(path: string): void {
    this.touched.add(path);
    this.picked.update((s) => {
      const next = new Set(s);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }

  /** Select all / None (board `Review`): ticks or unticks every file, agent's and user's. */
  protected pickAll(on: boolean): void {
    const all = this.allPaths();
    for (const p of all) this.touched.add(p);
    this.picked.set(new Set(on ? all : []));
  }

  protected openFile(path: string): void {
    this.workspace.openFile(this.runId(), path);
  }

  protected async load(): Promise<void> {
    const id = this.runId();
    await this.guard(async () => {
      const [files, own] = await Promise.all([this.runs.getDiff(id), this.runs.ownChanges(id)]);
      if (id !== this.runId()) return;
      this.files.set(files);
      this.own.set(own.files);
      this.direct.set(own.direct);
      // The agent's files go into the commit unless unticked; the user's own only when ticked.
      const prev = this.picked();
      const next = new Set<string>();
      for (const f of files) if (!this.touched.has(f.path) || prev.has(f.path)) next.add(f.path);
      for (const f of own.files) if (this.touched.has(f.path) && prev.has(f.path)) next.add(f.path);
      this.picked.set(next);
      this.loaded.set(true);
    });
    await this.loadSync();
  }

  private async loadSync(): Promise<void> {
    const root = this.root();
    if (!root) return;
    try {
      const status = await this.backend.syncStatus(root);
      if (root === this.root()) this.sync.set(status);
    } catch {
      this.sync.set(null); // not a repository, or git is missing: no sync row
    }
  }

  protected async push(): Promise<void> {
    const root = this.root();
    if (!root) return;
    await this.guard(async () => this.sync.set(await this.backend.push(root)));
  }

  protected startPr(): void {
    const text = (this.lastCommit ?? this.message()).trim();
    const nl = text.indexOf('\n');
    this.prTitle.set(nl < 0 ? text : text.slice(0, nl).trim());
    this.prBody.set(nl < 0 ? '' : text.slice(nl + 1).trim());
    this.prOpen.set(true);
    // It opens under the sync card, often below the fold of the panel.
    setTimeout(() => document.querySelector('.sc-pr')?.scrollIntoView?.({ block: 'nearest' }));
  }

  protected async createPr(): Promise<void> {
    const root = this.root();
    if (!root) return;
    let url: string | null = null;
    await this.guard(async () => {
      url = await this.backend.createPr(root, this.prTitle().trim(), this.prBody().trim());
    });
    if (!url) return;
    this.prOpen.set(false);
    await this.open(url);
    await this.loadSync();
  }

  protected async open(url: string): Promise<void> {
    await this.guard(() => this.backend.openUrl(url));
  }

  /** `strict`: from the dialog, which shows the error itself and stays open. */
  protected async revert(paths: string[], strict = false): Promise<void> {
    if (!paths.length) return;
    const id = this.runId();
    this.confirmingRevert.set(null);
    if (strict) {
      await this.runs.revertFiles(id, paths);
      this.committed.set(null);
    } else {
      await this.guard(async () => {
        await this.runs.revertFiles(id, paths);
        this.committed.set(null);
      });
    }
    await this.load();
    void this.workspace.refresh(id);
  }

  protected async apply(): Promise<void> {
    const id = this.runId();
    const paths = this.paths();
    let ok = false;
    await this.guard(async () => {
      await this.runs.acceptAll(id);
      ok = true;
    });
    // Files applied earlier and not committed yet still belong to the commit.
    if (ok) this.setApplied(id, [...new Set([...this.applied(), ...paths])]);
    await this.load();
    void this.workspace.refresh(id);
  }

  protected pickWriter(a: AgentId): void {
    this.chosenWriter.set(a === this.agent() ? null : a);
    this.writerOpen.set(false);
  }

  @HostListener('document:pointerdown', ['$event'])
  protected closeWriter(e: PointerEvent): void {
    if (this.writerOpen() && !(e.target as Element | null)?.closest?.('.rv-writer')) this.writerOpen.set(false);
  }

  @HostListener('document:keydown.escape')
  protected escWriter(): void { this.writerOpen.set(false); }

  /** Asks the agent for a message from the chosen files' diff; it replaces what is in the box. */
  protected async generate(): Promise<void> {
    const id = this.runId();
    const paths = this.commitPaths();
    if (!paths.length) return;
    this.generating.set(true);
    this.error.set(null);
    try {
      const text = await this.runs.suggestCommitMessage(id, paths, this.writer());
      if (id === this.runId()) this.edited.set(text);
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.generating.set(false);
    }
  }

  protected async commit(): Promise<void> {
    const id = this.runId();
    const paths = this.commitPaths();
    let hash: string | null = null;
    await this.guard(async () => {
      hash = await this.runs.commitFiles(id, paths, this.message().trim());
    });
    if (hash) this.lastCommit = this.message().trim();
    if (!hash) return;
    this.committed.set((hash as string).slice(0, 7));
    this.setApplied(id, []);
    this.edited.set(null);
    for (const p of paths) this.touched.delete(p);
    await this.load();
    void this.workspace.refresh(id);
  }

  private setApplied(runId: string, paths: string[]): void {
    this.workspace.applied.update(({ [runId]: _, ...rest }) => (paths.length ? { ...rest, [runId]: paths } : rest));
  }

  /** The files of a confirmation (board `ConfirmDelete`): path and +added −removed. */
  private items(): ConfirmItem[] {
    return this.files().map((f) => ({ name: f.path, value: f.binary ? t('code.chg.binary') : `+${this.count(f, '+')} −${this.count(f, '-')}`, tone: 'diff' as const }));
  }

  protected askRevertAll(e: Event): void {
    const n = this.files().length;
    this.confirm.ask({
      icon: 'undo', title: t('code.chg.revertTitle', { n }), desc: t('code.chg.revertDesc'), items: this.items(),
      note: t('code.chg.revertNote'), cta: t('code.chg.confirmRevertAll', { n }),
      run: () => this.revert(this.paths(), true),
    }, e.currentTarget as HTMLElement);
  }

  protected askDiscard(e: Event): void {
    this.confirm.ask({
      icon: 'trash', title: t('code.chg.discardTitle'), desc: t('code.chg.discardDesc'), items: this.items(),
      note: t('code.chg.discardNote'), cta: t('code.chg.confirmDiscard'),
      run: () => this.runs.discardWorktree(this.runId()),
    }, e.currentTarget as HTMLElement);
  }

  private async guard(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await work();
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
