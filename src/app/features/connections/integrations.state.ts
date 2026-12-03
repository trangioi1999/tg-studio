import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { AgentBackend } from '../../core/backend';
import { AgentCommand, AgentId, McpServer, NameValue, Skill, SkillTarget } from '../../core/protocol';
import { AGENT_IDS, AGENT_META } from '../../services/agents/agent-meta';
import { AgentsService } from '../../services/agents/agents.service';
import { WorkspaceService } from '../../services/workspace.service';
import { errorText } from '../../shared/utils/errors';
import { t } from '../../i18n/translate';

/** Agents whose skills the app lists and installs, and the folders each reads. */
export const SKILL_DIRS: Partial<Record<AgentId, { project: string; user: string | null }>> = {
  claude: { project: '.claude/skills', user: '~/.claude/skills' },
  codex: { project: '.agents/skills', user: null },
  kiro: { project: '.kiro/skills', user: '~/.kiro/skills' },
};

/** A skill an agent reports, placed in the group of where it comes from. */
export interface SkillRow {
  key: string;
  name: string;
  description: string;
  library: Skill | null;
  /** The library copy's install state in this row's folder. */
  target: SkillTarget | null;
  scope: 'project' | 'user' | null;
}

export interface SkillGroup {
  id: string;
  title: string;
  path: string | null;
  rows: SkillRow[];
}

/** A skill name without the marker the agent calls it with (`/`, Codex `$`). */
export const skillKey = (name: string) => name.trim().replace(/^[/$]/, '');

const EMPTY: McpServer = {
  id: '',
  name: '',
  transport: 'stdio',
  command: '',
  args: [],
  env: [],
  url: '',
  headers: [],
  agents: ['claude'],
  enabled: true,
  projects: [],
  tested: null,
};

/** What the Connections screen's parts share: MCP servers, the skill library, the open drawer, messages. Provided by Integrations. */
@Injectable()
export class IntegrationsState {
  private readonly backend = inject(AgentBackend);
  private readonly workspace = inject(WorkspaceService);
  readonly meta = AGENT_META;
  readonly agents = AGENT_IDS;
  readonly tab = signal<'mcp' | 'skills'>('mcp');
  readonly confirming = signal<string | null>(null);
  /** The Skill tab's sub-tab: an agent, or the library. `null` until the user picks one. */
  readonly skillTab = signal<AgentId | 'library' | null>(null);
  readonly presets = [
    { id: 'github', label: 'GitHub', key: null },
    { id: 'filesystem', label: 'Filesystem', key: null },
    { id: 'playwright', label: 'Playwright', key: null },
    { id: 'custom', label: '', key: 'connections.presetCustom' },
  ] as const;
  /** tg-bridge's tools, in the order of `bridge.rs`. */
  readonly bridgeTools = [
    { name: 'delegate', description: 'connections.tool.delegate' },
    { name: 'wait_delegated', description: 'connections.tool.waitDelegated' },
    { name: 'resolve_delegated', description: 'connections.tool.resolveDelegated' },
    { name: 'handoff_to', description: 'connections.tool.handoff' },
    { name: 'report_progress', description: 'connections.tool.reportProgress' },
    { name: 'write_note', description: 'connections.tool.writeNote' },
    { name: 'read_notes', description: 'connections.tool.readNotes' },
    { name: 'request_approval', description: 'connections.tool.requestApproval' },
    { name: 'get_task_context', description: 'connections.tool.taskContext' },
  ] as const;
  /** The MCP row whose card shows on the right: `bridge` or a server id; `null` picks the first server. */
  readonly selected = signal<string | null>(null);
  /** The server Test connection is running for. */
  readonly testing = signal<string | null>(null);
  /** The Skills tab's filter box. */
  readonly skillFilter = signal('');
  private returnFocus: HTMLElement | null = null;
  private readonly dismissInfo = effect((onCleanup) => {
    if (!this.info()) return;
    const timer = setTimeout(() => this.info.set(null), 4000);
    onCleanup(() => clearTimeout(timer));
  });
  /** The SKILL.md a new skill starts from, in the language of the interface. */
  get skillTemplate(): string {
    return t('connections.skillTemplate');
  }
  readonly servers = signal<McpServer[]>([]);
  readonly draft = signal<McpServer | null>(null);
  readonly skills = signal<Skill[]>([]);
  /** Install state of each library skill, per agent then per skill name. */
  readonly targets = signal<Partial<Record<AgentId, Record<string, SkillTarget[]>>>>({});
  readonly skillDraft = signal<string | null>(null);
  readonly busy = signal(false);
  readonly bridgeOn = signal(true);
  readonly error = signal<string | null>(null);
  readonly info = signal<string | null>(null);
  private readonly repo = computed(() => this.workspace.repo()?.root ?? null);
  /** The open repo, which a server can be limited to. */
  readonly repoRoot = this.repo;
  /** The selected row: `bridge`, or a server. */
  readonly current = computed<'bridge' | McpServer>(() => {
    const id = this.selected();
    const list = this.servers();
    if (id === 'bridge') return 'bridge';
    return list.find((s) => s.id === id) ?? list[0] ?? 'bridge';
  });
  /** Skills every agent reports, for the Skills tab's count. */
  readonly skillTotal = computed(() => this.skillAgents().reduce((n, a) => n + this.seenCount(a), 0));
  private readonly installed = inject(AgentsService);
  readonly folderName = computed(
    () => this.workspace.folder()?.split(/[\\/]/).filter(Boolean).pop() ?? null,
  );
  /** Installed agents that have skill folders: one sub-tab each. */
  readonly skillAgents = computed(() =>
    this.installed
      .agents()
      .filter((a) => a.path && SKILL_DIRS[a.id])
      .map((a) => a.id),
  );
  readonly activeSkillTab = computed<AgentId | 'library'>(() => {
    const picked = this.skillTab();
    const agents = this.skillAgents();
    if (picked === 'library') return 'library';
    if (picked && agents.includes(picked)) return picked;
    return agents[0] ?? 'library';
  });
  private readonly loadSeen = effect(() => {
    const folder = this.workspace.folder();
    const agents = this.skillAgents();
    untracked(() => agents.forEach((a) => void this.installed.loadCommands(a, folder)));
  });

  /** Install state follows the library, the agents and the open repo. */
  private readonly loadTargets = effect(() => {
    const skills = this.skills();
    const agents = this.skillAgents();
    const repo = this.repo();
    untracked(() => void this.fetchTargets(skills, agents, repo));
  });

  private targetsSeq = 0;
  private async fetchTargets(skills: Skill[], agents: AgentId[], repo: string | null): Promise<void> {
    const seq = ++this.targetsSeq;
    const perAgent = await Promise.all(
      agents.map(async (agent) => {
        const entries = await Promise.all(
          skills.map(
            async (k) =>
              [k.name, await this.backend.skillTargets(k.name, repo, agent).catch(() => [])] as const,
          ),
        );
        return [agent, Object.fromEntries(entries)] as const;
      }),
    );
    // An older read finishing late must not replace a newer one.
    if (seq === this.targetsSeq) this.targets.set(Object.fromEntries(perAgent));
  }

  /** The skills an agent reports in a session; `loading` while it is asked. */
  seenBy(agent: AgentId): AgentCommand[] | 'loading' {
    const list = this.installed.commandsFor(agent, this.workspace.folder());
    if (list === 'loading') return 'loading';
    return (list ?? []).filter((c) => c.kind === 'skill');
  }

  seenCount(agent: AgentId): number {
    const list = this.seenBy(agent);
    return list === 'loading' ? 0 : list.length;
  }

  loading(agent: AgentId): boolean {
    return this.seenBy(agent) === 'loading';
  }

  /** The active agent's skills, grouped: project, user, each plugin, then the rest. */
  readonly skillGroups = computed<SkillGroup[]>(() => {
    const agent = this.activeSkillTab();
    if (agent === 'library') return [];
    const seen = this.seenBy(agent);
    if (seen === 'loading') return [];
    const library = new Map(this.skills().map((k) => [k.name, k]));
    const targets = this.targets()[agent] ?? {};
    const dirs = SKILL_DIRS[agent];
    const groups = new Map<string, SkillGroup>();
    const group = (id: string, title: string, path: string | null) =>
      groups.get(id) ?? groups.set(id, { id, title, path, rows: [] }).get(id)!;
    for (const command of seen) {
      const key = skillKey(command.name);
      const source = command.source;
      const scope = source === 'project' || source === 'user' ? source : null;
      const g =
        source === 'project'
          ? group('project', t('connections.groupProject'), dirs?.project ?? null)
          : source === 'user'
            ? group('user', t('connections.groupUser'), dirs?.user ?? null)
            : source === 'plugin'
              ? group('plugin:' + (command.plugin ?? ''), t('connections.groupPlugin'), command.plugin)
              : group('other', t('connections.groupOther'), null);
      const prefix = command.plugin ? command.plugin + ':' : '';
      const k = library.get(key) ?? null;
      g.rows.push({
        key,
        name: prefix && key.startsWith(prefix) ? key.slice(prefix.length) : key,
        description: command.description,
        library: k,
        target: (k && scope && targets[key]?.find((x) => x.scope === scope)) || null,
        scope,
      });
    }
    const order = (id: string) => (id === 'project' ? 0 : id === 'user' ? 1 : id === 'other' ? 3 : 2);
    return [...groups.values()].sort((a, b) => order(a.id) - order(b.id));
  });

  /** Library skills the active agent does not report, with where they can be installed. */
  readonly notListed = computed(() => {
    const agent = this.activeSkillTab();
    if (agent === 'library') return [];
    const seen = this.seenBy(agent);
    const keys = new Set(seen === 'loading' ? [] : seen.map((c) => skillKey(c.name)));
    const targets = this.targets()[agent] ?? {};
    return this.skills()
      .filter((k) => !keys.has(k.name))
      .map((skill) => ({ skill, targets: targets[skill.name] ?? [] }));
  });

  /** Whether a skill passes the filter box (name or description). */
  matches(name: string, description: string): boolean {
    const q = this.skillFilter().trim().toLowerCase();
    return !q || name.toLowerCase().includes(q) || description.toLowerCase().includes(q);
  }

  /** The pill of a server: a failed test shows even when it is off, as on the board. */
  status(s: McpServer): 'ok' | 'fail' | 'off' | 'untested' {
    if (s.tested && !s.tested.ok) return 'fail';
    if (!s.enabled) return 'off';
    return s.tested ? 'ok' : 'untested';
  }

  /** The command or host, short: `npx server-github`, `mcp.figma.com`. */
  shortTarget(s: McpServer): string {
    if (s.transport === 'http') {
      try {
        return new URL(s.url ?? '').host;
      } catch {
        return s.url ?? '';
      }
    }
    const first = s.args.find((a) => !a.startsWith('-'));
    const pkg = first?.replace(/^@modelcontextprotocol\//, '').replace(/(.)@[^/@]+$/, '$1');
    return [s.command, pkg].filter(Boolean).join(' ');
  }

  /** A project root's folder name. */
  projectName(root: string): string {
    return root.split(/[\\/]/).filter(Boolean).pop() ?? root;
  }

  /** The row's second line: transport, target, then tools or the project it is for; a failed test shows its error. */
  summary(s: McpServer): string {
    if (s.tested && !s.tested.ok) return [s.transport, s.tested.error ?? t('connections.testFailed')].join(' · ');
    const tail = s.projects.length
      ? t('connections.onlyIn', { name: s.projects.map((p) => this.projectName(p)).join(', ') })
      : s.tested
        ? t('connections.toolCount', { n: s.tested.tools.length })
        : null;
    return [s.transport, this.shortTarget(s), tail].filter(Boolean).join(' · ');
  }

  /** Names of the values kept in Keychain (env for stdio, headers for http). */
  secretNames(s: McpServer): string[] {
    return (s.transport === 'stdio' ? s.env : s.headers).map((p) => p.name).filter(Boolean);
  }

  /** Agents that have this library skill installed as it is in the library. */
  installedIn(name: string): AgentId[] {
    const all = this.targets();
    return this.skillAgents().filter((a) => all[a]?.[name]?.some((x) => x.state === 'same'));
  }

  preset(kind: string): void {
    const server = { ...EMPTY };
    if (kind === 'github')
      Object.assign(server, {
        name: 'github',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-github'],
        env: [{ name: 'GITHUB_PERSONAL_ACCESS_TOKEN', value: '' }],
      });
    if (kind === 'filesystem')
      Object.assign(server, {
        name: 'filesystem',
        command: 'npx',
        args: [
          '-y',
          '@modelcontextprotocol/server-filesystem',
          ...(this.workspace.folder() ? [this.workspace.folder()!] : []),
        ],
      });
    if (kind === 'playwright')
      Object.assign(server, {
        name: 'playwright',
        command: 'npx',
        args: ['@playwright/mcp@latest'],
      });
    this.edit(server);
  }

  editSkill(content: string): void {
    this.returnFocus = document.activeElement as HTMLElement;
    this.draft.set(null);
    this.skillDraft.set(content);
  }

  closeDrawer(): void {
    if (!this.draft() && this.skillDraft() === null) return;
    this.draft.set(null);
    this.skillDraft.set(null);
    this.returnFocus?.focus();
  }

  trapFocus(event: KeyboardEvent): void {
    if (event.key !== 'Tab') return;
    const elements = Array.from(
      (event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(
        'button:not(:disabled), input, textarea, [tabindex="0"]',
      ),
    );
    const first = elements[0],
      last = elements[elements.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  patchPair(index: number, change: Partial<NameValue>): void {
    const d = this.draft();
    if (!d) return;
    const field = d.transport === 'stdio' ? 'env' : 'headers';
    this.patch({
      [field]: d[field].map((pair, i) => (i === index ? { ...pair, ...change } : pair)),
    });
  }

  addPair(): void {
    const d = this.draft();
    if (!d) return;
    const field = d.transport === 'stdio' ? 'env' : 'headers';
    this.patch({ [field]: [...d[field], { name: '', value: '' }] });
  }

  removePair(index: number): void {
    const d = this.draft();
    if (!d) return;
    const field = d.transport === 'stdio' ? 'env' : 'headers';
    this.patch({ [field]: d[field].filter((_, i) => i !== index) });
  }

  rescan(): void {
    const folder = this.workspace.folder();
    for (const a of this.skillAgents()) {
      this.installed.invalidateCommands(a, folder);
      void this.installed.loadCommands(a, folder);
    }
  }

  /** Reads servers, skills and the tg-bridge switch. */
  init(): void {
    void this.reload().catch((e: unknown) =>
      this.error.set(errorText(e)),
    );
  }

  target(s: McpServer): string {
    return s.transport === 'http' ? (s.url ?? '') : [s.command, ...s.args].join(' ');
  }

  lines(text: string): string[] {
    return text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
  }

  flip(list: AgentId[], a: AgentId): AgentId[] {
    return list.includes(a) ? list.filter((x) => x !== a) : [...list, a];
  }

  edit(s: McpServer): void {
    // A preset picked inside the open drawer keeps the button that opened it.
    if (!this.draft()) this.returnFocus = document.activeElement as HTMLElement;
    this.skillDraft.set(null);
    this.draft.set({
      ...s,
      args: [...s.args],
      env: [...s.env],
      headers: [...s.headers],
      agents: [...s.agents],
    });
  }

  patch(change: Partial<McpServer>): void {
    this.draft.update((d) => (d ? { ...d, ...change } : d));
  }

  async save(): Promise<void> {
    const d = this.draft();
    if (!d) return;
    await this.guard(async () => {
      const clean = {
        ...d,
        command: d.transport === 'stdio' ? d.command : null,
        url: d.transport === 'http' ? d.url : null,
      };
      const saved = await this.backend.saveMcpServer(clean);
      this.closeDrawer();
      this.info.set(t('connections.savedServer', { name: saved.name }));
    });
  }

  async toggle(s: McpServer, a: AgentId): Promise<void> {
    await this.guard(() =>
      this.backend.saveMcpServer({ ...s, agents: this.flip(s.agents, a) }).then(() => undefined),
    );
  }

  async remove(s: McpServer): Promise<void> {
    await this.guard(() => this.backend.deleteMcpServer(s.id));
    if (this.selected() === s.id) this.selected.set(null);
  }

  /** Off keeps the server but hands it to no session. */
  async setEnabled(s: McpServer, on: boolean): Promise<void> {
    await this.guard(() => this.backend.saveMcpServer({ ...s, enabled: on }).then(() => undefined));
  }

  /** Starts the server and lists its tools; the result stays on the server. */
  async test(s: McpServer): Promise<void> {
    this.testing.set(s.id);
    try {
      await this.guard(async () => {
        const done = await this.backend.testMcpServer(s.id);
        if (done.tested?.ok) this.info.set(t('connections.testOk', { name: done.name, n: done.tested.tools.length }));
      });
    } finally {
      this.testing.set(null);
    }
  }

  /** Import folder: a folder with a SKILL.md goes into the library. */
  async importFolder(): Promise<void> {
    const path = await this.backend.pickFolder().catch(() => null);
    if (!path) return;
    await this.guard(async () => {
      const skill = await this.backend.importSkillFolder(path);
      this.info.set(t('connections.imported', { name: skill.name }));
    });
  }

  async saveSkill(): Promise<void> {
    const content = this.skillDraft();
    if (content === null) return;
    await this.guard(async () => {
      const skill = await this.backend.saveSkill(content);
      this.closeDrawer();
      this.info.set(t('connections.savedSkill', { name: skill.name }));
    });
  }

  async removeSkill(k: Skill): Promise<void> {
    await this.guard(() => this.backend.deleteSkill(k.name));
  }

  async install(k: Skill, target: SkillTarget, agent: AgentId): Promise<void> {
    await this.guard(async () => {
      const done = await this.backend.installSkill(k.name, target.scope, this.repo(), agent);
      this.installed.invalidateCommands(agent, this.workspace.folder());
      void this.installed.loadCommands(agent, this.workspace.folder());
      this.info.set(
        done.backup
          ? t('connections.installedBackup', { name: k.name, path: done.path, backup: done.backup })
          : t('connections.installed', { name: k.name, path: done.path }),
      );
    });
  }

  /** Copies a skill the agent already has into the library. */
  async importSkill(agent: AgentId, row: SkillRow): Promise<void> {
    if (!row.scope) return;
    const scope = row.scope;
    await this.guard(async () => {
      const skill = await this.backend.importSkill(agent, row.key, scope, this.repo());
      this.info.set(t('connections.imported', { name: skill.name }));
    });
  }

  async setBridge(on: boolean): Promise<void> {
    await this.guard(async () => {
      await this.backend.setSetting('bridge', JSON.stringify({ enabled: on }));
      this.info.set(
        on ? t('connections.bridgeOn') : t('connections.bridgeOff'),
      );
    });
  }

  async reload(): Promise<void> {
    try {
      const raw = await this.backend.getSetting('bridge');
      this.bridgeOn.set(raw ? JSON.parse(raw).enabled !== false : true);
    } catch {
      this.bridgeOn.set(true);
    }
    this.servers.set(await this.backend.listMcpServers());
    const skills = await this.backend.listSkills();
    this.skills.set(skills);
  }

  private async guard(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    this.info.set(null);
    try {
      await work();
      this.confirming.set(null);
      await this.reload();
    } catch (e) {
      this.error.set(errorText(e));
    } finally {
      this.busy.set(false);
    }
  }
}
