import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import { AccountLimits, AgentEvent, AgentOptions, Approval, Place, SessionPrefs, BridgeNote, AgentId, CheckResult, Composite, DetectedAgent, FileDiff, McpServer, OwnChanges, GitPlan, Pick, PriceRow, Project, Skill, SkillInstalled, SkillTarget, StoredRun, UsageRow, AgentCommand, ResourceReport, AppVersion, BackgroundFile, Account, AccountsState, AccountInfo, LoginBrowser, LoginBrowserState, ProxySettings, ProxyEntry, PathReport, ConnTest, GatewayModel, LimitWindow, LatestVersion, SyncStatus, TerminalInfo, TerminalCommand, ProjectSettings } from './protocol';

export type Unlisten = () => void;
export type SettingKey = 'budgets' | 'bridge' | 'agents';

/** Everything the UI needs from the native core. Two implementations: real (Tauri) and mock (browser). */
/** The MIME type of a saved background, from the extension the core gave it. */
export function backgroundType(id: string): string {
  const ext = id.split('.').pop();
  return ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
}

export abstract class AgentBackend {
  abstract readonly mode: 'native' | 'mock';
  abstract detectAgents(): Promise<DetectedAgent[]>;
  /** The operating system's folder dialog; null when cancelled. */
  abstract pickFolder(): Promise<string | null>;
  /** Normalizes and checks a typed or picked path; rejects with a message for the user. */
  abstract openProject(path: string): Promise<Project>;
  /** Paths relative to an opened project, sorted, using `/`. */
  abstract listProjectFiles(root: string): Promise<string[]>;
  /** Reads a file of an opened project. There is no way to write through here. */
  abstract readProjectFile(root: string, path: string): Promise<string>;
  /** An image of an opened project as a data URL. */
  abstract readProjectImage(root: string, path: string): Promise<string>;
  abstract gitPlan(root: string): Promise<GitPlan>;
  /** Makes the folder a repository with a first commit, never including secrets. */
  abstract gitPrepare(root: string, name: string | null, email: string | null): Promise<Project>;
  abstract start(agent: AgentId, prompt: string, cwd: string, thread?: string | null, resumeFrom?: string | null, scope?: string | null, prefs?: SessionPrefs | null, account?: string | null): Promise<string>;
  /** Opens a session without prompting to read the agent's model and effort choices. */
  abstract agentOptions(agent: AgentId, cwd: string | null, account?: string | null): Promise<AgentOptions>;
  /** Skills and commands the agent offers in this folder; opens a session without a prompt (no tokens). */
  abstract agentCommands(agent: AgentId, cwd: string | null, account?: string | null): Promise<AgentCommand[]>;
  /** Window buttons of the app's own title bar. */
  abstract windowAction(action: 'minimize' | 'maximize' | 'close'): Promise<void>;
  /** An OS notification, asking for permission the first time. False when it was not shown. */
  abstract notify(title: string, body: string): Promise<boolean>;
  /**
   * `reuse`: continue in the worktree of this finished run. `singleTurn`: close the session
   * after one turn (a pipeline step). `recap`: sent first unless the session can be reopened.
   */
  /** Opens the agent's session ahead of the first message of a new conversation in `repo`. */
  abstract warmTask(agent: AgentId, repo: string, scope: string | null, account?: string | null): Promise<void>;
  /** `fresh`: keep `reuse`'s folder but open a new session told `recap`, instead of reloading the old one.
   * `compact`: reload it and compact it (Claude's `/compact`) before the prompt. */
  abstract startTask(agent: AgentId, prompt: string, repo: string, group?: string | null, reuse?: string | null, singleTurn?: boolean, recap?: string | null, thread?: string | null, scope?: string | null, prefs?: SessionPrefs | null, place?: Place | null, base?: string | null, approval?: Approval | null, fresh?: boolean, compact?: boolean, account?: string | null): Promise<string>;
  /** Changes how an open code task answers permission requests. */
  abstract setApproval(runId: string, approval: Approval): Promise<void>;
  /** Local branches a draft can start from. */
  abstract listBranches(repo: string): Promise<string[]>;
  /** Continues the run's open session; no new agent process starts. */
  abstract sendMessage(runId: string, prompt: string): Promise<void>;
  abstract respondPermission(runId: string, requestId: string, optionId: string, always: boolean): Promise<void>;
  abstract getDiff(runId: string): Promise<FileDiff[]>;
  /** Applies every pending change of the run at once; returns the number of files. */
  abstract acceptAll(runId: string): Promise<number>;
  /** Every staged file of the run's repository: what a commit would include. */
  abstract commitAccepted(runId: string, message: string): Promise<string>;
  /** Uncommitted files of a direct run's folder that the agent did not change. */
  abstract ownChanges(runId: string): Promise<OwnChanges>;
  /** Files back to how they were before the agent changed them; new files are deleted. */
  abstract revertFiles(runId: string, paths: string[]): Promise<void>;
  /** Commits exactly these files from the user's folder; returns the commit hash. */
  abstract commitFiles(runId: string, paths: string[], message: string): Promise<string>;
  /** A commit message for these files, written read-only by the agent (Claude unless Codex). */
  abstract suggestCommitMessage(runId: string, paths: string[], agent: AgentId, account?: string | null): Promise<string>;
  /** The project's branch against its remote. */
  abstract syncStatus(root: string): Promise<SyncStatus>;
  /** Pushes the project's branch, setting its upstream the first time; never forces. */
  abstract push(root: string): Promise<SyncStatus>;
  /** Pushes if needed, opens a GitHub PR for the branch and returns its URL. */
  abstract createPr(root: string, title: string, body: string): Promise<string>;
  /** Opens an http(s) link in the system browser. */
  abstract openUrl(url: string): Promise<void>;
  /** Shows an opened project's folder in Finder / Explorer. */
  abstract revealFolder(root: string): Promise<void>;
  abstract discardWorktree(runId: string): Promise<void>;
  /** Hides a conversation's runs from history and removes their drafts; usage stays counted. */
  abstract deleteRuns(runIds: string[]): Promise<void>;
  /** Builds a composite worktree from hunks picked across runs of one group. */
  abstract composeRuns(picks: Pick[]): Promise<Composite>;
  /** Runs the user's command (e.g. npm test) in the composite. */
  abstract checkComposite(id: string, command: string): Promise<CheckResult>;
  abstract applyComposite(id: string): Promise<number>;
  abstract commitComposite(id: string, message: string): Promise<string>;
  abstract discardComposite(id: string): Promise<void>;
  /** Paths relative to the task's worktree, sorted. */
  abstract listFiles(runId: string): Promise<string[]>;
  abstract readFile(runId: string, path: string): Promise<string>;
  /** An image of a run's draft as a data URL. */
  abstract readImage(runId: string, path: string): Promise<string>;
  /** Overwrites an existing worktree file; refused while the agent runs. */
  abstract writeFile(runId: string, path: string, content: string): Promise<void>;
  abstract stop(runId: string): Promise<void>;
  /** Run history saved by earlier app sessions, newest first. */
  abstract listRuns(): Promise<StoredRun[]>;
  /** Latest plan limits each CLI reported, kept across restarts. */
  abstract accountLimits(): Promise<AccountLimits[]>;
  /** Memory and CPU of the app and of each agent's process tree. */
  abstract resourceUsage(): Promise<ResourceReport>;
  /** This build's version and commit. */
  abstract appVersion(): Promise<AppVersion>;
  /** Saves a file attached to a message (base64) and returns its full path. */
  abstract saveAttachment(name: string, data: string): Promise<string>;
  /** An attached image as a data URL, for its preview. */
  abstract readAttachment(path: string): Promise<string>;
  /** Copies a picked background image (base64) into the app's data folder. */
  abstract saveBackground(data: string): Promise<BackgroundFile>;
  abstract listBackgrounds(): Promise<BackgroundFile[]>;
  /** The image's bytes; the caller wraps them in a `blob:` URL. */
  abstract readBackground(id: string): Promise<Blob>;
  abstract deleteBackground(id: string): Promise<void>;
  abstract listAccounts(): Promise<AccountsState>;
  /** `secrets`: values typed this time, by key; the rest stay as saved. */
  abstract saveAccount(account: Account, secrets: Record<string, string>): Promise<Account>;
  abstract deleteAccount(id: string): Promise<void>;
  abstract setActiveAccount(agent: AgentId, id: string): Promise<AccountsState>;
  abstract setGatewayRoute(id: string | null): Promise<AccountsState>;
  abstract revealAccountSecret(id: string, key: string): Promise<string>;
  /** `id`, or `default:<agent>` for the agent's own configuration. */
  abstract accountInfo(id: string): Promise<AccountInfo>;
  abstract accountUsage(id: string): Promise<LimitWindow[] | null>;
  /** Signs a plan login out of its CLI (`claude auth logout`, `codex logout`). */
  abstract signOut(id: string): Promise<void>;
  /** A terminal running the agent's login for this account (key `login:<id>`). */
  abstract startLogin(id: string, cols: number, rows: number): Promise<TerminalInfo>;
  abstract codexApiLogin(id: string, key: string): Promise<void>;
  /** `~/.claude/settings.json` without the keys a paste drops. */
  abstract importClaudeSettings(): Promise<string>;
  /** Where sign-in pages open (`accounts::browser`), with the browsers found. */
  abstract getLoginBrowser(): Promise<LoginBrowserState>;
  abstract setLoginBrowser(settings: LoginBrowser): Promise<LoginBrowserState>;
  /** Minutes an idle agent session stays open (`system::idle`); 0 = never closed. */
  abstract getIdleLimit(): Promise<number>;
  abstract setIdleLimit(minutes: number): Promise<number>;
  abstract getProxy(): Promise<ProxySettings>;
  /** `password`: undefined keeps the saved one, '' removes it. */
  abstract saveProxy(settings: ProxySettings, password?: string): Promise<ProxySettings>;
  abstract listProxies(): Promise<ProxyEntry[]>;
  /** `password`: '' removes it, undefined keeps it. An empty id adds a new entry. */
  abstract saveProxyEntry(entry: ProxyEntry, password?: string): Promise<ProxyEntry[]>;
  abstract deleteProxyEntry(id: string): Promise<ProxyEntry[]>;
  /** Every agent through a saved proxy, or direct with null. */
  abstract useProxy(id: string | null): Promise<ProxySettings>;
  /** One agent through a saved proxy, or direct with null; the others keep theirs. */
  abstract useProxyFor(agent: AgentId, id: string | null): Promise<ProxySettings>;
  abstract testProxyEntry(id: string): Promise<ConnTest>;
  abstract testConnection(agent: AgentId, account?: string | null): Promise<ConnTest>;
  abstract gatewayModels(url: string, key?: string | null, account?: string | null): Promise<GatewayModel[]>;
  /** The newest published version; needs the network. */
  abstract latestVersion(): Promise<LatestVersion>;
  /** Stops a leftover child process that belongs to no live conversation. */
  abstract killProcess(pid: number): Promise<void>;
  /** Ask the agent for a fresh reading of its context window; the answer arrives as a `context` event. */
  abstract refreshContext(runId: string): Promise<void>;
  /** Asks Claude Code's local `/usage` (no tokens); null when it reports none. At most once a minute. */
  abstract refreshClaudeLimits(): Promise<AccountLimits | null>;
  /** Kiro's plan credits from `kiro-cli /usage`; null when Kiro is missing or says nothing. */
  abstract refreshKiroLimits(): Promise<AccountLimits | null>;
  /** Runs started since `since` (epoch ms), newest first, with final usage. */
  abstract usageReport(since: number): Promise<UsageRow[]>;
  abstract listPrices(): Promise<PriceRow[]>;
  /** A new price from `price.fromMs` on; earlier runs keep their price. */
  abstract addPrice(price: PriceRow): Promise<void>;
  abstract getSetting(key: SettingKey): Promise<string | null>;
  abstract setSetting(key: SettingKey, value: string): Promise<void>;
  /** tg-bridge notes of the task this run belongs to. */
  abstract bridgeNotes(runId: string): Promise<BridgeNote[]>;
  /** Saves a text export (CSV) to the Downloads folder; returns where it went. */
  abstract saveExport(name: string, content: string): Promise<string>;
  /** Local diagnostics report (no secrets); the user saves and sends it by hand. */
  abstract diagnostics(): Promise<Record<string, unknown>>;
  abstract pathReport(): Promise<PathReport>;
  abstract listMcpServers(): Promise<McpServer[]>;
  /** Validates and stores; returns the server with its id. */
  abstract saveMcpServer(server: McpServer): Promise<McpServer>;
  abstract deleteMcpServer(id: string): Promise<void>;
  /** Starts the server, lists its tools and keeps the result on it. */
  abstract testMcpServer(id: string): Promise<McpServer>;
  abstract listSkills(): Promise<Skill[]>;
  /** Saves a SKILL.md (front matter needs name + description); returns it parsed. */
  abstract saveSkill(content: string): Promise<Skill>;
  abstract deleteSkill(name: string): Promise<void>;
  /** Install status per location of `agent`'s skill folders; `repo` adds the project location. */
  abstract skillTargets(name: string, repo: string | null, agent: AgentId): Promise<SkillTarget[]>;
  abstract installSkill(name: string, scope: 'project' | 'user', repo: string | null, agent: AgentId): Promise<SkillInstalled>;
  /** Copies a skill `agent` already has in its project or user folder into the library. */
  abstract importSkill(agent: AgentId, name: string, scope: 'project' | 'user', repo: string | null): Promise<Skill>;
  /** Import folder: copies `<path>/SKILL.md` into the library; never replaces a library skill. */
  abstract importSkillFolder(path: string): Promise<Skill>;
  abstract onEvent(handler: (event: AgentEvent) => void): Promise<Unlisten>;
  /** Where the run's agent works: its draft, or the project folder with the subfolder. */
  abstract runDir(runId: string): Promise<string>;
  abstract projectSettings(root: string): Promise<ProjectSettings>;
  abstract setProjectSettings(root: string, settings: ProjectSettings): Promise<void>;
  /** Runs the project's check command where the run works; null when the project has none. */
  abstract runProjectCheck(runId: string): Promise<CheckResult | null>;
  /** The shell of `key` (a conversation); an open one is returned as is. */
  abstract terminalOpen(key: string, cwd: string, cols: number, rows: number): Promise<TerminalInfo>;
  abstract terminalWrite(id: string, data: string): Promise<void>;
  abstract terminalResize(id: string, cols: number, rows: number): Promise<void>;
  abstract terminalClose(id: string): Promise<void>;
  abstract onTerminalOutput(handler: (id: string, data: string) => void): Promise<Unlisten>;
  abstract onTerminalExit(handler: (id: string, code: number | null) => void): Promise<Unlisten>;
  /** Command blocks of shells with the integration (zsh, bash); others send none. */
  abstract onTerminalCommand(handler: (e: TerminalCommand) => void): Promise<Unlisten>;
}

export const isTauri = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export class TauriBackend extends AgentBackend {
  readonly mode = 'native' as const;
  detectAgents() {
    return invoke<DetectedAgent[]>('detect_agents');
  }
  async pickFolder() {
    const picked = await open({ directory: true, multiple: false });
    return typeof picked === 'string' ? picked : null;
  }
  openProject(path: string) {
    return invoke<Project>('open_project', { path });
  }
  listProjectFiles(root: string) {
    return invoke<string[]>('list_project_files', { root });
  }
  readProjectFile(root: string, path: string) {
    return invoke<string>('read_project_file', { root, path });
  }
  readProjectImage(root: string, path: string) {
    return invoke<string>('read_project_image', { root, path });
  }
  gitPlan(root: string) {
    return invoke<GitPlan>('git_plan', { root });
  }
  gitPrepare(root: string, name: string | null, email: string | null) {
    return invoke<Project>('git_prepare', { root, name, email });
  }
  start(agent: AgentId, prompt: string, cwd: string, thread: string | null = null, resumeFrom: string | null = null, scope: string | null = null, prefs: SessionPrefs | null = null, account: string | null = null) {
    return invoke<string>('start_agent', { agent, prompt, cwd, thread, resumeFrom, scope, prefs, account });
  }
  agentCommands(agent: AgentId, cwd: string | null, account: string | null = null) {
    return invoke<AgentCommand[]>('agent_commands', { agent, cwd, account });
  }
  agentOptions(agent: AgentId, cwd: string | null, account: string | null = null) {
    return invoke<AgentOptions>('agent_options', { agent, cwd, account });
  }
  async windowAction(action: 'minimize' | 'maximize' | 'close') {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const w = getCurrentWindow();
    if (action === 'minimize') await w.minimize();
    else if (action === 'maximize') await w.toggleMaximize();
    else await w.close();
  }
  async notify(title: string, body: string) {
    const n = await import('@tauri-apps/plugin-notification');
    let ok = await n.isPermissionGranted();
    if (!ok) ok = (await n.requestPermission()) === 'granted';
    if (ok) n.sendNotification({ title, body });
    return ok;
  }
  warmTask(agent: AgentId, repo: string, scope: string | null, account: string | null = null) {
    return invoke<void>('warm_task', { agent, repo, scope, account });
  }
  startTask(agent: AgentId, prompt: string, repo: string, group: string | null = null, reuse: string | null = null, singleTurn = false, recap: string | null = null, thread: string | null = null, scope: string | null = null, prefs: SessionPrefs | null = null, place: Place | null = null, base: string | null = null, approval: Approval | null = null, fresh = false, compact = false, account: string | null = null) {
    return invoke<string>('start_task', { agent, prompt, repo, group, reuse, singleTurn, recap, thread, scope, prefs, place, base, approval, fresh, compact, account });
  }
  setApproval(runId: string, approval: Approval) {
    return invoke<void>('set_approval', { runId, approval });
  }
  listBranches(repo: string) {
    return invoke<string[]>('list_branches', { repo });
  }
  sendMessage(runId: string, prompt: string) {
    return invoke<void>('send_message', { runId, prompt });
  }
  respondPermission(runId: string, requestId: string, optionId: string, always: boolean) {
    return invoke<void>('respond_permission', { runId, requestId, optionId, always });
  }
  getDiff(runId: string) {
    return invoke<FileDiff[]>('get_diff', { runId });
  }
  acceptAll(runId: string) {
    return invoke<number>('accept_all', { runId });
  }
  commitAccepted(runId: string, message: string) {
    return invoke<string>('commit_accepted', { runId, message });
  }
  ownChanges(runId: string) {
    return invoke<OwnChanges>('own_changes', { runId });
  }
  revertFiles(runId: string, paths: string[]) {
    return invoke<void>('revert_files', { runId, paths });
  }
  commitFiles(runId: string, paths: string[], message: string) {
    return invoke<string>('commit_files', { runId, paths, message });
  }
  suggestCommitMessage(runId: string, paths: string[], agent: AgentId, account: string | null = null) {
    return invoke<string>('suggest_commit_message', { runId, paths, agent, account });
  }
  syncStatus(root: string) {
    return invoke<SyncStatus>('git_sync_status', { root });
  }
  push(root: string) {
    return invoke<SyncStatus>('git_push', { root });
  }
  createPr(root: string, title: string, body: string) {
    return invoke<string>('create_pr', { root, title, body });
  }
  openUrl(url: string) {
    return invoke<void>('open_url', { url });
  }
  revealFolder(root: string) {
    return invoke<void>('reveal_folder', { root });
  }
  discardWorktree(runId: string) {
    return invoke<void>('discard_worktree', { runId });
  }
  deleteRuns(runIds: string[]) {
    return invoke<void>('delete_runs', { runIds });
  }
  composeRuns(picks: Pick[]) {
    return invoke<Composite>('compose_runs', { picks });
  }
  checkComposite(id: string, command: string) {
    return invoke<CheckResult>('check_composite', { id, command });
  }
  applyComposite(id: string) {
    return invoke<number>('apply_composite', { id });
  }
  commitComposite(id: string, message: string) {
    return invoke<string>('commit_composite', { id, message });
  }
  discardComposite(id: string) {
    return invoke<void>('discard_composite', { id });
  }
  listFiles(runId: string) {
    return invoke<string[]>('list_worktree_files', { runId });
  }
  readFile(runId: string, path: string) {
    return invoke<string>('read_worktree_file', { runId, path });
  }
  readImage(runId: string, path: string) {
    return invoke<string>('read_worktree_image', { runId, path });
  }
  writeFile(runId: string, path: string, content: string) {
    return invoke<void>('write_worktree_file', { runId, path, content });
  }
  stop(runId: string) {
    return invoke<void>('stop_agent', { runId });
  }
  listRuns() {
    return invoke<StoredRun[]>('list_runs');
  }
  accountLimits() {
    return invoke<AccountLimits[]>('account_limits');
  }
  resourceUsage() {
    return invoke<ResourceReport>('resource_usage');
  }
  saveAttachment(name: string, data: string) {
    return invoke<string>('save_attachment', { name, data });
  }
  readAttachment(path: string) {
    return invoke<string>('read_attachment', { path });
  }
  saveBackground(data: string) {
    return invoke<BackgroundFile>('save_background', { data });
  }
  listBackgrounds() {
    return invoke<BackgroundFile[]>('list_backgrounds');
  }
  async readBackground(id: string) {
    const bytes = await invoke<ArrayBuffer>('read_background', { id });
    return new Blob([bytes], { type: backgroundType(id) });
  }
  deleteBackground(id: string) {
    return invoke<void>('delete_background', { id });
  }
  appVersion() {
    return invoke<AppVersion>('app_version');
  }
  listAccounts() { return invoke<AccountsState>('list_accounts'); }
  saveAccount(account: Account, secrets: Record<string, string>) { return invoke<Account>('save_account', { account, secrets }); }
  deleteAccount(id: string) { return invoke<void>('delete_account', { id }); }
  setActiveAccount(agent: AgentId, id: string) { return invoke<AccountsState>('set_active_account', { agent, id }); }
  setGatewayRoute(id: string | null) { return invoke<AccountsState>('set_gateway_route', { id }); }
  revealAccountSecret(id: string, key: string) { return invoke<string>('reveal_account_secret', { id, key }); }
  accountInfo(id: string) { return invoke<AccountInfo>('account_info', { id }); }
  accountUsage(id: string) { return invoke<LimitWindow[] | null>('account_usage', { id }); }
  signOut(id: string) { return invoke<void>('sign_out', { id }); }
  startLogin(id: string, cols: number, rows: number) { return invoke<TerminalInfo>('start_login', { id, cols, rows }); }
  codexApiLogin(id: string, key: string) { return invoke<void>('codex_api_login', { id, key }); }
  importClaudeSettings() { return invoke<string>('import_claude_settings'); }
  getLoginBrowser() { return invoke<LoginBrowserState>('get_login_browser'); }
  setLoginBrowser(settings: LoginBrowser) { return invoke<LoginBrowserState>('set_login_browser', { settings }); }
  getIdleLimit() { return invoke<number>('get_idle_limit'); }
  setIdleLimit(minutes: number) { return invoke<number>('set_idle_limit', { minutes }); }
  getProxy() { return invoke<ProxySettings>('get_proxy'); }
  saveProxy(settings: ProxySettings, password?: string) { return invoke<ProxySettings>('save_proxy', { settings, password: password ?? null }); }
  listProxies() { return invoke<ProxyEntry[]>('list_proxies'); }
  saveProxyEntry(entry: ProxyEntry, password?: string) { return invoke<ProxyEntry[]>('save_proxy_entry', { entry, password: password ?? null }); }
  deleteProxyEntry(id: string) { return invoke<ProxyEntry[]>('delete_proxy_entry', { id }); }
  useProxy(id: string | null) { return invoke<ProxySettings>('use_proxy', { id }); }
  useProxyFor(agent: AgentId, id: string | null) { return invoke<ProxySettings>('use_proxy_for', { agent, id }); }
  testProxyEntry(id: string) { return invoke<ConnTest>('test_proxy_entry', { id }); }
  testConnection(agent: AgentId, account: string | null = null) { return invoke<ConnTest>('test_connection', { agent, account }); }
  gatewayModels(url: string, key: string | null = null, account: string | null = null) { return invoke<GatewayModel[]>('gateway_models', { url, key, account }); }
  latestVersion() {
    return invoke<LatestVersion>('latest_version');
  }
  killProcess(pid: number) {
    return invoke<void>('kill_process', { pid });
  }
  refreshContext(runId: string) {
    return invoke<void>('refresh_context', { runId });
  }
  refreshClaudeLimits() {
    return invoke<AccountLimits | null>('refresh_claude_limits');
  }
  refreshKiroLimits() {
    return invoke<AccountLimits | null>('refresh_kiro_limits');
  }
  usageReport(since: number) {
    return invoke<UsageRow[]>('usage_report', { since: Math.max(0, Math.floor(since)) });
  }
  listPrices() {
    return invoke<PriceRow[]>('list_prices');
  }
  addPrice(price: PriceRow) {
    return invoke<void>('add_price', { price });
  }
  getSetting(key: SettingKey) {
    return invoke<string | null>('get_setting', { key });
  }
  setSetting(key: SettingKey, value: string) {
    return invoke<void>('set_setting', { key, value });
  }
  bridgeNotes(runId: string) {
    return invoke<BridgeNote[]>('bridge_notes', { runId });
  }
  saveExport(name: string, content: string) {
    return invoke<string>('save_export', { name, content });
  }
  diagnostics() {
    return invoke<Record<string, unknown>>('diagnostics');
  }
  pathReport() {
    return invoke<PathReport>('path_report');
  }
  listMcpServers() {
    return invoke<McpServer[]>('list_mcp_servers');
  }
  saveMcpServer(server: McpServer) {
    return invoke<McpServer>('save_mcp_server', { server });
  }
  deleteMcpServer(id: string) {
    return invoke<void>('delete_mcp_server', { id });
  }
  testMcpServer(id: string) {
    return invoke<McpServer>('test_mcp_server', { id });
  }
  listSkills() {
    return invoke<Skill[]>('list_skills');
  }
  saveSkill(content: string) {
    return invoke<Skill>('save_skill', { content });
  }
  deleteSkill(name: string) {
    return invoke<void>('delete_skill', { name });
  }
  skillTargets(name: string, repo: string | null, agent: AgentId) {
    return invoke<SkillTarget[]>('skill_targets', { name, repo, agent });
  }
  installSkill(name: string, scope: 'project' | 'user', repo: string | null, agent: AgentId) {
    return invoke<SkillInstalled>('install_skill', { name, scope, repo, agent });
  }
  importSkill(agent: AgentId, name: string, scope: 'project' | 'user', repo: string | null) {
    return invoke<Skill>('import_skill', { agent, name, scope, repo });
  }
  importSkillFolder(path: string) {
    return invoke<Skill>('import_skill_folder', { path });
  }
  runDir(runId: string) {
    return invoke<string>('run_dir', { runId });
  }
  projectSettings(root: string) {
    return invoke<ProjectSettings>('project_settings', { root });
  }
  setProjectSettings(root: string, settings: ProjectSettings) {
    return invoke<void>('set_project_settings', { root, settings });
  }
  runProjectCheck(runId: string) {
    return invoke<CheckResult | null>('run_project_check', { runId });
  }
  terminalOpen(key: string, cwd: string, cols: number, rows: number) {
    return invoke<TerminalInfo>('terminal_open', { key, cwd, cols, rows });
  }
  terminalWrite(id: string, data: string) {
    return invoke<void>('terminal_write', { id, data });
  }
  terminalResize(id: string, cols: number, rows: number) {
    return invoke<void>('terminal_resize', { id, cols, rows });
  }
  terminalClose(id: string) {
    return invoke<void>('terminal_close', { id });
  }
  onTerminalOutput(handler: (id: string, data: string) => void) {
    return listen<{ id: string; data: string }>('terminal-output', (e) => handler(e.payload.id, e.payload.data));
  }
  onTerminalExit(handler: (id: string, code: number | null) => void) {
    return listen<{ id: string; code: number | null }>('terminal-exit', (e) => handler(e.payload.id, e.payload.code));
  }
  onTerminalCommand(handler: (e: TerminalCommand) => void) {
    return listen<TerminalCommand>('terminal-command', (e) => handler(e.payload));
  }
  onEvent(handler: (event: AgentEvent) => void) {
    return listen<AgentEvent>('agent-event', (e) => handler(e.payload));
  }
}
