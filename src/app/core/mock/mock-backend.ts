import { AgentBackend, SettingKey, Unlisten, backgroundType } from '../backend';
import { AccountLimits, AgentEvent, AgentOptions, BridgeNote, AgentId, CheckResult, Composite, DetectedAgent, FileDiff, McpServer, OwnChange, OwnChanges, Pick, PriceRow, Project, Skill, SkillInstalled, SkillTarget, StoredRun, Usage, UsageRow, GitPlan, AgentCommand, ProcStat, ResourceReport, UsageGroup, AppVersion, BackgroundFile, LatestVersion, Account, AccountsState, AccountInfo, LoginBrowser, LoginBrowserState, ProxySettings, ProxyEntry, PathReport, ConnTest, GatewayModel, LimitWindow, SyncStatus, TerminalInfo, TerminalCommand, ProjectSettings, JsonValue } from '../protocol';
import { AGENT_META } from '../../services/agents/agent-meta';
import { appError } from '../../shared/utils/errors';
import { mockContents, mockDiff, mockLimits, parseSkill } from './mock-fixtures';

/** The version the mock reports; `npm run version:sync` keeps it equal to package.json. */
const APP_VERSION = '1.0.10';

interface MockRun {
  /** Its session waits for more messages after a turn. */
  open?: boolean;
  agent: AgentId;
  /** Shown in the usage table, as the core stores it. */
  prompt: string;
  timers: ReturnType<typeof setTimeout>[];
  active: boolean;
}

interface MockTask {
  files: FileDiff[];
  contents: Map<string, string>;
  /** Mock worktree path, so tool locations look like a real adapter's. */
  root: string;
  accepted: number;
  /** Paths accepted but not committed yet. */
  staged: Set<string>;
  pending: boolean;
  /** Direct runs: uncommitted files the user changed before the agent started. */
  own: OwnChange[];
  direct: boolean;
}

/** Each agent gets a slightly different result, so the compare view has something to compare. */
/** The skills and commands each mock agent reports. */
function mockCommands(agent: AgentId): AgentCommand[] {
  const c = (name: string, description: string, kind: AgentCommand['kind'], source: AgentCommand['source'], insert: string, plugin: string | null = null, hint: string | null = null): AgentCommand =>
    ({ name, description, kind, source, plugin, hint, insert });
  if (agent === 'codex') return [
    c('$review-checklist', 'Danh sách kiểm tra khi review của dự án', 'skill', 'project', '$review-checklist '),
    c('$documents:documents', 'Tạo và sửa tài liệu .docx', 'skill', 'plugin', '$documents:documents ', 'documents'),
    c('plan', 'Turn plan mode on.', 'command', null, '/plan '),
    c('review', 'Review uncommitted changes, or review with custom instructions.', 'command', null, '/review '),
  ];
  if (agent === 'kiro') return [
    c('kiro-spec', 'Viết requirements.md, design.md, tasks.md', 'skill', 'project', '/kiro-spec '),
    c('release-notes', 'Viết ghi chú phát hành theo mẫu của dự án', 'skill', 'project', '/release-notes '),
    c('context', 'Manage context files', 'command', null, '/context '),
  ];
  return [
    c('release-notes', 'Viết ghi chú phát hành theo mẫu của dự án', 'skill', 'project', '/release-notes '),
    c('formflow-init', 'FormFlow Angular Project Scaffold', 'skill', 'user', '/formflow-init '),
    c('superpowers:brainstorming', 'You MUST use this before any creative work', 'skill', 'plugin', '/superpowers:brainstorming ', 'superpowers'),
    c('superpowers:writing-plans', 'Use when you have a spec or requirements for a multi-step task', 'skill', 'plugin', '/superpowers:writing-plans ', 'superpowers'),
    c('compact', 'Free up context by summarizing the conversation so far', 'command', null, '/compact ', null, '<optional custom summarization instructions>'),
    c('model', 'Set the AI model for Claude Code', 'command', null, '/model ', null, '<model>'),
  ];
}

export class MockBackend extends AgentBackend {
  readonly mode = 'mock' as const;
  private runs = new Map<string, MockRun>();
  private tasks = new Map<string, MockTask>();
  /** A run's own subagents (`<run>~n`), stopped with it. */
  private subagents = new Map<string, string[]>();
  private composites = new Map<string, FileDiff[]>();
  /** Board SettingsBudget's table; Claude reports its own cost, so its rows are only a fallback. */
  private prices: PriceRow[] = (() => {
    const day = 86_400_000, at = Date.now();
    const row = (agent: AgentId, model: string, input: number, output: number, cachedInput: number, cacheWrite: number | null, ago: number): PriceRow =>
      ({ agent, model, fromMs: at - ago * day, input, output, cachedInput, cacheWrite });
    return [
      row('claude', 'claude-opus-4-5', 5, 25, 0.5, 6.25, 9),
      row('claude', 'claude-sonnet-4-5', 3, 15, 0.3, 3.75, 65),
      row('claude', 'claude-haiku-4-5', 1, 5, 0.1, 1.25, 49),
      row('codex', 'gpt-5-codex', 1.25, 10, 0.125, null, 79),
      row('gemini', 'gemini-2.5-pro', 1.25, 10, 0.31, null, 169),
    ];
  })();
  /** The Connections board's servers: one tested, one for a single project, one failing, one off. */
  private mcp: McpServer[] = [
    { id: 'gh', name: 'github', transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'], env: [{ name: 'GITHUB_TOKEN', value: '' }], url: null, headers: [], agents: ['claude', 'codex', 'kiro'], enabled: true, projects: [],
      tested: { ok: true, tools: ['create_issue', 'create_pull_request', 'get_file_contents', 'list_commits', 'search_code', 'add_issue_comment', 'create_branch', 'create_or_update_file', 'fork_repository', 'get_issue', 'get_pull_request', 'get_pull_request_diff', 'list_branches', 'list_issues', 'list_pull_requests', 'merge_pull_request', 'push_files', 'search_issues', 'search_repositories', 'search_users', 'update_issue', 'update_pull_request', 'get_me', 'list_tags', 'get_commit', 'create_repository'], error: null, at: Date.now() - 3_600_000 } },
    { id: 'fg', name: 'figma', transport: 'http', command: null, args: [], env: [], url: 'https://mcp.figma.com/mcp', headers: [{ name: 'Authorization', value: '' }], agents: ['claude'], enabled: true, projects: ['/Users/you/projects/tg-studio'],
      tested: { ok: true, tools: ['get_code', 'get_image', 'get_variable_defs'], error: null, at: Date.now() - 7_200_000 } },
    { id: 'pg', name: 'postgres-local', transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-postgres', 'postgresql://localhost:5432/dev'], env: [], url: null, headers: [], agents: ['claude'], enabled: false, projects: [],
      tested: { ok: false, tools: [], error: 'could not reach localhost:5432', at: Date.now() - 600_000 } },
    { id: 'pw', name: 'playwright', transport: 'stdio', command: 'npx', args: ['@playwright/mcp'], env: [], url: null, headers: [], agents: ['claude', 'codex'], enabled: false, projects: [], tested: null },
  ];
  private skills = new Map<string, string>();
  private installed = new Map<string, string>();
  private settings = new Map<string, string>();
  /** Runs of this browser session, so the ledger also shows what was just run. */
  private ledger = new Map<string, UsageRow>();
  private handlers: ((e: AgentEvent) => void)[] = [];

  async detectAgents(): Promise<DetectedAgent[]> {
    return [
      { id: 'claude', name: 'Claude Code', binary: 'claude', path: '/usr/local/bin/claude', version: 'mock', headless: true, auth: 'ok' },
      { id: 'codex', name: 'Codex', binary: 'codex', path: '/opt/homebrew/bin/codex', version: 'mock', headless: true, auth: 'ok' },
      { id: 'gemini', name: 'Gemini CLI', binary: 'gemini', path: '~/.nvm/.../gemini', version: 'mock', headless: true, auth: 'ok' },
      { id: 'kiro', name: 'Kiro CLI', binary: 'kiro-cli', path: '~/.local/bin/kiro-cli', version: 'mock', headless: false, auth: 'ok' },
    ];
  }

  async pickFolder(): Promise<string | null> {
    return '/Users/you/projects/demo';
  }

  /** Path words imitate each state: missing, nogit, nocommit. */
  async openProject(path: string): Promise<Project> {
    const root = path.trim().replace(/[\\/]+$/, '');
    if (!root || root.includes('missing')) throw appError('workspace.pathMissing', `Đường dẫn không tồn tại: ${path.trim()}`, { path: path.trim() });
    const name = root.split(/[\\/]/).pop() ?? root;
    const git = root.includes('nogit') ? 'none' : root.includes('nocommit') ? 'no_commits' : 'ready';
    const prepared = this.prepared.has(root);
    return {
      root, name, branch: git === 'none' && !prepared ? null : 'main', git: prepared ? 'ready' : git, adjusted: null,
      uncommitted: root.includes('dirty') ? 3 : 0, gitUser: !root.includes('noname'),
    };
  }

  private readonly prepared = new Set<string>();

  async gitPlan(_root: string): Promise<GitPlan> {
    return { files: 12, ignore: ['.env', 'node_modules/'] };
  }

  async gitPrepare(root: string, name: string | null, _email: string | null): Promise<Project> {
    if (root.includes('noname') && !name?.trim()) throw appError('workspace.noGitIdentity', 'Git chưa có tên và email để commit. Hãy nhập cả hai.');
    this.prepared.add(root);
    return this.openProject(root);
  }

  async listProjectFiles(_root: string): Promise<string[]> {
    return ['README.md', 'package.json', 'public/logo.png', 'src/app/app.ts'];
  }

  async readProjectImage(_root: string, path: string): Promise<string> {
    return mockImage(path);
  }

  async readProjectFile(_root: string, path: string): Promise<string> {
    return `// ${path}\n// Nội dung mẫu của mock mode.\n`;
  }

  async agentCommands(agent: AgentId): Promise<AgentCommand[]> {
    await new Promise((r) => setTimeout(r, 300));
    return mockCommands(agent);
  }

  async agentOptions(agent: AgentId): Promise<AgentOptions> {
    await new Promise((r) => setTimeout(r, 300));
    const effort = { id: 'effort', current: 'default', options: ['default', 'low', 'medium', 'high'].map((v) => ({ value: v, name: v === 'default' ? 'Default' : v[0].toUpperCase() + v.slice(1), description: null })) };
    if (agent === 'claude') return {
      model: { id: 'model', current: 'default', options: [
        { value: 'default', name: 'Default (recommended)', description: 'Sonnet 4.6 · cân bằng' },
        { value: 'claude-opus-4-6', name: 'Opus 4.6', description: 'Mạnh nhất cho việc phức tạp' },
        { value: 'claude-sonnet-4-6', name: 'Sonnet 4.6', description: 'Hiệu quả cho việc thường ngày' },
        { value: 'claude-haiku-4-5', name: 'Haiku 4.5', description: 'Nhanh nhất' },
      ] },
      effort,
    };
    if (agent === 'codex') return {
      model: { id: 'model', current: 'gpt-5-codex', options: [
        { value: 'gpt-5-codex', name: 'gpt-5-codex', description: 'Tối ưu cho code' },
        { value: 'gpt-5', name: 'gpt-5', description: 'Đa năng' },
      ] },
      effort,
    };
    if (agent === 'kiro') return {
      model: { id: 'model', current: 'auto', options: [
        { value: 'auto', name: 'Auto', description: 'Kiro tự chọn model' },
        { value: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5', description: null },
        { value: 'claude-haiku-4.5', name: 'Claude Haiku 4.5', description: null },
      ] },
      effort: null,
    };
    return { model: null, effort: null };
  }

  async windowAction(): Promise<void> {}
  readonly notified: { title: string; body: string }[] = [];
  async notify(title: string, body: string): Promise<boolean> {
    this.notified.push({ title, body });
    return true;
  }

  readonly approvals = new Map<string, string>();
  async setApproval(runId: string, approval: string): Promise<void> {
    this.approvals.set(runId, approval);
  }

  async listBranches(): Promise<string[]> {
    return ['main', 'develop', 'release/v0.0.5'];
  }

  async start(agent: AgentId, prompt: string, _cwd?: string, _thread: string | null = null, _resumeFrom: string | null = null, _scope: string | null = null): Promise<string> {
    const runId = crypto.randomUUID();
    // Claude keeps one process for a whole Chỉ hỏi conversation, as the core does.
    const run: MockRun = { agent, prompt, timers: [], active: true, open: agent === 'claude' };
    this.runs.set(runId, run);
    const emit = (partial: Partial<AgentEvent>, delay: number) => {
      run.timers.push(setTimeout(() => {
        if (partial.kind === 'exit') run.active = false;
        this.emit({ runId, agent, kind: 'log', line: null, usage: null, code: null, data: null, atMs: Date.now(), ...partial });
      }, delay));
    };
    const usage: Usage = {
      inputTokens: 1800 + Math.round(Math.random() * 4000),
      cachedInputTokens: 12000,
      outputTokens: 400 + Math.round(Math.random() * 900),
      costUsd: agent === 'claude' ? 0.02 + Math.random() * 0.05 : null,
      source: agent === 'claude' ? 'reported' : 'tokens',
      cumulative: true,
    };
    emit({ kind: 'started', line: `mock ${agent} · ${prompt.slice(0, 40)}` }, 50);
    emit({ line: '› đọc cấu trúc thư mục' }, 400);
    emit({ line: '› read src/app/app.ts' }, 900);
    emit({ line: 'Dự án dùng **Angular 21** (đọc từ `package.json`). Điểm đáng chú ý:\n\n- Signal forms chính thức\n- Build nhanh hơn với esbuild\n- Không có breaking change đáng kể\n\n```json\n\"@angular/core\": \"21.2.20\"\n```' }, 1500);
    emit({ kind: 'usage', usage }, 1900);
    if (agent === 'claude') emit({ kind: 'limits', data: mockLimits() as unknown as AgentEvent['data'] }, 1950);
    this.endTurn(runId, run, 2100);
    return runId;
  }

  /** A scripted code task: approval card, then two changed files to review. */
  /** The mock starts instantly: nothing to open ahead of time. */
  async warmTask(_agent: AgentId, _repo: string, _scope: string | null): Promise<void> {}

  async startTask(agent: AgentId, prompt: string, repo: string, _group: string | null = null, reuse: string | null = null, singleTurn = false, _recap: string | null = null, _thread: string | null = null, _scope: string | null = null, _prefs: unknown = null, _place: string | null = null, _base: string | null = null, approval: string | null = null): Promise<string> {
    const previous = reuse ? this.task(reuse) : null;
    if (reuse && this.runs.get(reuse)?.active) throw appError('task.previousRunning', 'Bước trước vẫn đang chạy.');
    const runId = crypto.randomUUID();
    const run: MockRun = { agent, prompt, timers: [], active: true, open: !singleTurn };
    this.runs.set(runId, run);
    this.tasks.set(runId, previous
      ? { files: previous.files, contents: previous.contents, root: previous.root, accepted: 0, staged: previous.staged, pending: true, own: previous.own, direct: previous.direct }
      : { files: [], contents: mockContents(agent, false), root: `${repo}/.tg/worktrees/${runId}`, accepted: 0, staged: new Set<string>(), pending: true,
          own: _place === 'draft' ? [] : [{ path: 'src/styles.scss', status: 'M' }], direct: _place !== 'draft' });
    const send = (partial: Partial<AgentEvent>, delay: number) => this.later(runId, run, partial, delay);
    send({ kind: 'started', line: `mock ${agent} · ${repo}` }, 20);
    if (approval === 'deny') {
      // Chỉ hỏi through ACP: reads, answers, changes nothing.
      send({ kind: 'tool', data: { toolCallId: 'r1', title: 'Đọc package.json', kind: 'read', status: 'completed' } }, 60);
      send({ kind: 'message', data: { text: 'Dự án dùng **Angular 22** (mock). Mình chỉ đọc, không sửa tệp nào.' } }, 120);
      // Asked to change something, Claude in plan mode writes a plan instead (the `AskOnly` board's card).
      if (agent === 'claude' && /đổi|sửa|thêm|change|fix|add|make/i.test(prompt)) {
        const content = `1. Đọc chỗ cần đổi cho: ${prompt.slice(0, 60)}\n2. Sửa mã trong \`src/app\`.\n3. Thêm test cạnh tệp đã sửa.\n4. Chạy \`npm test\`.`;
        send({ kind: 'tool', data: { toolCallId: 'w1', title: 'Write ~/.claude/plans/mock-plan.md', kind: 'edit', status: 'completed',
          rawInput: { file_path: '/Users/mock/.claude/plans/mock-plan.md', content }, _meta: { claudeCode: { toolName: 'Write' } } } }, 160);
      }
      this.tasks.get(runId)!.pending = false;
      this.endTurn(runId, run, 200);
      return runId;
    }
    send({ kind: 'message', data: { text: 'Mình sẽ chạy test ' } }, 60);
    send({ kind: 'message', data: { text: 'trước khi sửa.' } }, 100);
    send({ kind: 'plan', data: { entries: [
      { content: 'Chạy test hiện tại', status: 'in_progress' },
      { content: `Sửa theo yêu cầu: ${[...prompt.split('\n')[0]].slice(0, 40).join('')}`, status: 'pending' },
    ] } }, 140);
    send({ kind: 'tool', data: { toolCallId: 't1', title: 'npm test -- --watch=false', kind: 'execute', status: 'pending', rawInput: { command: 'npm test -- --watch=false', description: 'Chạy toàn bộ test' } } }, 180);
    if (approval === 'auto') {
      // Tự làm: no card; the run goes on as if allowed.
      setTimeout(() => void this.respondPermission(runId, `perm-${runId}`, 'allow', false).catch(() => {}), 220);
      return runId;
    }
    send({
      kind: 'permission',
      data: {
        requestId: `perm-${runId}`,
        toolCall: mockToolCall(prompt, this.tasks.get(runId)!.root),
        options: [
          { optionId: 'allow', name: 'Allow once', kind: 'allow_once' },
          { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
          { optionId: 'reject', name: 'Deny', kind: 'reject_once' },
        ],
        rule: /mcp/i.test(prompt) ? null : /sửa tệp|edit a file/i.test(prompt) ? 'src/app/app.ts' : 'npm test *',
      },
    }, 220);
    return runId;
  }

  async respondPermission(runId: string, requestId: string, optionId: string, _always: boolean): Promise<void> {
    const run = this.runs.get(runId);
    const task = this.tasks.get(runId);
    if (!run || !task?.pending) throw appError('task.permissionEnded', 'Yêu cầu duyệt đã kết thúc.');
    task.pending = false;
    const allowed = optionId !== 'reject';
    const send = (partial: Partial<AgentEvent>, delay: number) => this.later(runId, run, partial, delay);
    send({ kind: 'permission_resolved', data: { requestId } }, 0);
    send({ kind: 'tool', data: { toolCallId: 't1', status: allowed ? 'completed' : 'failed' } }, 40);
    const file = `${task.root}/src/app/app.ts`;
    send({ kind: 'tool', data: { toolCallId: 't3', title: 'grep -rn "title" src/app', kind: 'search', status: 'completed', rawInput: { pattern: 'title' }, content: [{ type: 'content', content: { type: 'text', text: 'src/app/app.ts:11' } }] } }, 60);
    send({ kind: 'tool', data: { toolCallId: 't4', title: 'Đọc src/app/app.ts', kind: 'read', status: 'completed', locations: [{ path: file }], content: [{ type: 'content', content: { type: 'text', text: 'a\nb\nc\n' } }] } }, 70);
    send({ kind: 'tool', data: { toolCallId: 't2', title: 'Sửa src/app/app.ts', kind: 'edit', status: 'pending', locations: [{ path: file, line: 11 }] } }, 80);
    // The edit lands in the worktree only when the tool call completes, like a real agent.
    this.later(runId, run, { kind: 'tool', data: { toolCallId: 't2', status: 'completed', content: [{ type: 'diff', path: file }] } }, 450, () => {
      task.contents = mockContents(run.agent, true);
      task.files = mockDiff(run.agent);
    });
    send({ kind: 'bridge', line: '◆ tg-bridge · Sửa tiêu đề (60%)', data: { tool: 'report_progress', step: 'Sửa tiêu đề', pct: 60, note: null } }, 300);
    // "chia việc" / "giao" in the request: Claude delegates the tests to Codex and waits for it.
    const delegating = run.agent === 'claude' && /chia|giao/i.test(run.prompt);
    const late = delegating ? 2300 : 0;
    if (run.agent === 'claude') this.subagentMock(runId, 'Tìm nơi đặt tiêu đề', 60);
    if (delegating) this.delegateMock(runId, run);
    else if (run.agent === 'claude') {
      send({ kind: 'bridge', line: '◆ tg-bridge · đề xuất chuyển cho codex: Viết test cho tiêu đề mới', data: { tool: 'handoff_to', id: `handoff-${runId}`, agent: 'codex', task: 'Viết test cho tiêu đề mới', files: ['src/app/app.spec.ts'] } }, 470);
    }
    if (delegating) send({ kind: 'message', data: { text: 'Mình sửa tiêu đề; giao **Codex** viết test và một **Claude** phụ cập nhật docs, chạy song song.\n\n' } }, 320);
    send({ kind: 'message', data: { text: delegating
      ? 'fix: sửa lỗi theo yêu cầu\n\nĐã sửa tiêu đề trong `src/app/app.ts`. Codex viết xong test trong `src/app/app.spec.ts`, Claude phụ cập nhật `docs/user-guide.md`; cả hai đã gộp vào thư mục.'
      : 'fix: sửa lỗi theo yêu cầu\n\nĐã sửa tiêu đề trong `src/app/app.ts` và chạy lại **toàn bộ test**:\n\n- Đổi chuỗi tiêu đề\n- Cập nhật test liên quan' } }, 500 + late);
    send({ kind: 'plan', data: { entries: [
      { content: 'Chạy test hiện tại', status: allowed ? 'completed' : 'pending' },
      { content: 'Sửa theo yêu cầu', status: 'completed' },
    ] } }, 520 + late);
    send({
      kind: 'usage',
      usage: { inputTokens: 2400, cachedInputTokens: 12000, outputTokens: 610, costUsd: run.agent === 'claude' ? 0.04 : null, source: run.agent === 'claude' ? 'reported' : 'tokens', cumulative: true },
    }, 540 + late);
    this.endTurn(runId, run, 580 + late);
  }

  /**
   * One of Claude's own subagents, as `TaskSession::subagent_update` sends it: run `<parent>~n`,
   * `started` naming the parent and the title, its tool calls and messages, `exit` when idle.
   */
  private subagentMock(parentId: string, title: string, at: number): void {
    const subs = this.subagents.get(parentId) ?? [];
    const id = `${parentId}~${subs.length + 1}`;
    const sub: MockRun = { agent: 'claude', prompt: title, timers: [], active: true };
    this.runs.set(id, sub);
    this.subagents.set(parentId, [...subs, id]);
    const send = (partial: Partial<AgentEvent>, delay: number) => this.later(id, sub, partial, at + delay);
    send({ kind: 'started', line: `Subagent · ${title}`, data: { parent: parentId, subagent: true, title } }, 0);
    send({ kind: 'tool', data: { toolCallId: 's1', title: 'Tìm "title" trong src/app', kind: 'search', status: 'pending' } }, 80);
    send({ kind: 'tool', data: { toolCallId: 's1', status: 'completed' } }, 300);
    send({ kind: 'tool', data: { toolCallId: 's2', title: 'Đọc src/app/app.ts', kind: 'read', status: 'completed' } }, 420);
    send({ kind: 'message', data: { text: 'Tiêu đề nằm ở `src/app/app.ts`, dòng 11.' } }, 600);
    send({ kind: 'exit', code: 0, data: { status: 'done' } }, 800);
  }

  /** Mock tg-bridge `delegate`: a Codex and a helper Claude nested in the parent, merged back when done. */
  private delegateMock(parentId: string, parent: MockRun): void {
    this.delegateOne(parentId, parent, { n: 1, agent: 'codex', task: 'Viết test cho tiêu đề mới', file: 'src/app/app.spec.ts',
      reply: 'Đã thêm 3 test cho tiêu đề mới trong `src/app/app.spec.ts`.', cost: null, at: 340, takes: 1500 });
    this.delegateOne(parentId, parent, { n: 2, agent: 'claude', task: 'Cập nhật tiêu đề trong docs/user-guide.md', file: 'docs/user-guide.md',
      reply: 'Đã đổi tiêu đề ở mục 3 của `docs/user-guide.md`.', cost: 0.01, at: 380, takes: 1000 });
  }

  private delegateOne(parentId: string, parent: MockRun, o: { n: number; agent: AgentId; task: string; file: string; reply: string; cost: number | null; at: number; takes: number }): void {
    const id = `dlg-${parentId}-${crypto.randomUUID().slice(0, 8)}-${o.n}`;
    const childId = crypto.randomUUID();
    const name = AGENT_META[o.agent].name;
    // In the user's folder the child works there too; only a draft parent gives it a draft.
    const parentTask = this.tasks.get(parentId);
    const root = parentTask?.direct ? parentTask.root : `${parentTask?.root ?? '/mock'}/.tg/worktrees/${childId}`;
    const worktree = parentTask?.direct ? null : root;
    const base = { id, parent: parentId, agent: o.agent, task: o.task, summary: null, filesChanged: [] as string[], conflicts: [] as string[] };
    const toParent = (data: Record<string, unknown>, line: string, delay: number, effect?: () => void) =>
      this.later(parentId, parent, { kind: 'bridge', line, data: { ...base, ...data } }, delay, effect);
    toParent({ tool: 'delegate', child: null, status: 'running', worktree: null }, `◆ tg-bridge · giao cho ${name}: ${o.task}`, o.at, () => {
      const child: MockRun = { agent: o.agent, prompt: o.task, timers: [], active: true, open: false };
      this.runs.set(childId, child);
      this.tasks.set(childId, { files: [], contents: mockContents(o.agent, false), root, accepted: 0, staged: new Set<string>(), pending: false, own: [], direct: false });
      const send = (partial: Partial<AgentEvent>, delay: number) => this.later(childId, child, partial, delay);
      const t = (f: number) => Math.round(o.takes * f);
      send({ kind: 'started', line: `mock ${o.agent} · ${root}`, data: { parent: parentId } }, 10);
      send({ kind: 'tool', data: { toolCallId: 'c1', title: 'Đọc src/app/app.ts', kind: 'read', status: 'completed' } }, t(0.2));
      send({ kind: 'tool', data: { toolCallId: 'c2', title: `Sửa ${o.file}`, kind: 'edit', status: 'pending', locations: [{ path: `${root}/${o.file}`, line: 1 }] } }, t(0.4));
      send({ kind: 'tool', data: { toolCallId: 'c2', status: 'completed' } }, t(0.7));
      send({ kind: 'message', data: { text: o.reply } }, t(0.85));
      send({ kind: 'usage', usage: { inputTokens: 1800, cachedInputTokens: 6000, outputTokens: 420, costUsd: o.cost, source: o.cost === null ? 'tokens' : 'reported', cumulative: true } }, t(0.9));
      send({ kind: 'exit', code: 0, data: { status: 'done' } }, o.takes);
      toParent({ tool: 'delegate', child: childId, status: 'running', worktree }, `◆ tg-bridge · giao cho ${name}: ${o.task}`, 30);
      toParent({ tool: 'delegate_done', child: childId, status: 'done', worktree: null, filesChanged: [o.file], summary: o.reply },
        `◆ tg-bridge · ${name} done: ${o.task}`, o.takes + 100);
    });
  }

  /** A session that stays open waits for the next message; a pipeline step ends. */
  private endTurn(runId: string, run: MockRun, delay: number): void {
    if (delay > 300) {
      const live = (f: number, out: number) => this.later(runId, run, { kind: 'progress', data: { inputTokens: run.agent === 'claude' ? 1800 : null, outputTokens: out, estimated: run.agent !== 'claude' } }, delay * f);
      live(0.3, 120); live(0.6, 480); live(0.85, 900);
    }
    if (run.open) {
      this.later(runId, run, { kind: 'turn_end', data: { status: 'done' } }, delay);
      this.later(runId, run, this.contextEvent(runId, run.agent), delay + 20);
    } else this.later(runId, run, { kind: 'exit', code: 0, data: { status: 'done' } }, delay);
  }

  async sendMessage(runId: string, prompt: string): Promise<void> {
    const run = this.runs.get(runId);
    if (!run?.open) throw appError('task.sessionClosed', 'Phiên này đã đóng.');
    if (run.active) throw appError('task.agentBusy', 'Agent đang chạy. Hãy chờ hoặc dừng trước.');
    run.active = true;
    this.later(runId, run, { kind: 'user', line: prompt }, 0);
    // A later message can delegate again: its nested agents sit under that message.
    if (run.agent === 'claude' && /chia|giao/i.test(prompt)) {
      this.delegateMock(runId, run);
      this.later(runId, run, { kind: 'message', data: { text: 'Đã giao lại cho **Codex** và một **Claude** phụ; cả hai xong rồi.' } }, 2300);
      this.endTurn(runId, run, 2500);
      return;
    }
    const reply = `Về "${prompt.slice(0, 60)}", mình xem lại các phần liên quan:\n\n- \`src/app/app.ts\`: trạng thái và các hàm chính\n- \`src/app\`: giao diện và dịch vụ\n- \`docs/\`: tài liệu dự án`;
    this.later(runId, run, { kind: 'message', data: { text: reply } }, 300);
    this.endTurn(runId, run, 700);
  }

  async getDiff(runId: string): Promise<FileDiff[]> {
    return this.task(runId).files;
  }

  async acceptAll(runId: string): Promise<number> {
    const task = this.task(runId);
    if (this.runs.get(runId)?.active) throw appError('task.busyAccept', 'Agent vẫn đang chạy. Hãy chờ agent xong rồi mới dùng bản này.');
    if (!task.files.length) throw appError('workspace.nothingToApply', 'Không còn thay đổi nào để áp dụng.');
    const count = task.files.length;
    task.accepted += task.files.reduce((n, f) => n + f.hunks.length, 0);
    for (const f of task.files) task.staged.add(f.path);
    task.files = [];
    return count;
  }

  async commitAccepted(runId: string, message: string): Promise<string> {
    const task = this.task(runId);
    if (!task.accepted) throw appError('unknown', 'Chưa có thay đổi nào được chấp nhận để commit.');
    if (!message.trim()) throw appError('workspace.emptyCommitMessage', 'Hãy nhập nội dung commit.');
    task.accepted = 0;
    task.staged.clear();
    return 'abc1234def5678';
  }

  async ownChanges(runId: string): Promise<OwnChanges> {
    const task = this.task(runId);
    return { direct: task.direct, files: task.own };
  }

  async revertFiles(runId: string, paths: string[]): Promise<void> {
    if (this.runs.get(runId)?.active) throw appError('task.busyRevert', 'Agent đang sửa. Hãy dừng hoặc chờ agent xong rồi mới hoàn tác.');
    const task = this.task(runId);
    const missing = paths.find((p) => !task.files.some((f) => f.path === p));
    if (missing) throw appError('workspace.notPendingAnymore', `${missing} không còn trong thay đổi của agent; hãy tải lại.`, { path: missing });
    task.files = task.files.filter((f) => !paths.includes(f.path));
  }

  /** Commits made in the mock since the last push. */
  private ahead = 0;
  private pushed = false;
  private pr: string | null = null;

  async syncStatus(root: string): Promise<SyncStatus> {
    // A path naming "noremote" simulates a repository without a remote.
    if (root.includes('noremote')) return { branch: 'main', upstream: null, ahead: 0, behind: 0, remote: null, github: false, gh: true, defaultBranch: null, prUrl: null };
    return { branch: 'tg/demo', upstream: this.pushed ? 'origin/tg/demo' : null, ahead: this.ahead, behind: 0, remote: 'origin', github: true, gh: true, defaultBranch: 'main', prUrl: this.pr };
  }

  async push(root: string): Promise<SyncStatus> {
    if (root.includes('noremote')) throw appError('workspace.noRemote', 'Repo chưa có remote để push.');
    await new Promise((r) => setTimeout(r, 400));
    this.ahead = 0;
    this.pushed = true;
    return this.syncStatus(root);
  }

  async createPr(root: string, title: string, _body: string): Promise<string> {
    if (!title.trim()) throw appError('workspace.prTitleEmpty', 'Hãy nhập tiêu đề PR.');
    await this.push(root);
    this.pr = 'https://github.com/example/demo/pull/1';
    return this.pr;
  }

  async openUrl(url: string): Promise<void> {
    window.open(url, '_blank', 'noopener');
  }

  /** The browser has no file manager: nothing to show. */
  async revealFolder(_root: string): Promise<void> {}

  async commitFiles(runId: string, paths: string[], message: string): Promise<string> {
    if (this.runs.get(runId)?.active) throw appError('task.busyCommit', 'Agent đang sửa. Hãy dừng hoặc chờ agent xong rồi mới commit.');
    if (!paths.length) throw appError('workspace.noFilesToCommit', 'Chưa chọn tệp nào để commit.');
    if (!message.trim()) throw appError('workspace.emptyCommitMessage', 'Hãy nhập nội dung commit.');
    const task = this.task(runId);
    task.files = task.files.filter((f) => !paths.includes(f.path));
    task.own = task.own.filter((f) => !paths.includes(f.path));
    for (const p of paths) task.staged.delete(p);
    this.ahead += 1;
    return 'abc1234def5678';
  }

  async suggestCommitMessage(runId: string, paths: string[], _agent: AgentId, _account: string | null = null): Promise<string> {
    if (!paths.length) throw appError('workspace.noFilesToCommit', 'Chưa chọn tệp nào để commit.');
    this.task(runId);
    await new Promise((r) => setTimeout(r, 600));
    const names = paths.map((p) => p.slice(p.lastIndexOf('/') + 1)).join(', ');
    return `feat(ui): update ${names}\n\n- ${paths.length} file(s) changed by the agent`;
  }

  async discardWorktree(runId: string): Promise<void> {
    this.task(runId);
    await this.stop(runId);
    this.tasks.delete(runId);
    this.runs.delete(runId);
  }

  async deleteRuns(runIds: string[]): Promise<void> {
    if (runIds.some((id) => this.runs.get(id)?.active)) throw appError('task.stopBeforeDelete', 'Hãy dừng agent trước khi xoá cuộc trò chuyện.');
    for (const id of runIds) {
      if (this.runs.has(id)) await this.stop(id);
      this.tasks.delete(id);
      this.runs.delete(id);
    }
  }

  async listFiles(runId: string): Promise<string[]> {
    return [...this.task(runId).contents.keys()].sort();
  }

  async readImage(_runId: string, path: string): Promise<string> {
    return mockImage(path);
  }

  async readFile(runId: string, path: string): Promise<string> {
    const text = this.task(runId).contents.get(path);
    if (text === undefined) throw appError('unknown', `Không mở được ${path}.`);
    return text;
  }

  async writeFile(runId: string, path: string, content: string): Promise<void> {
    const task = this.task(runId);
    if (this.runs.get(runId)?.active) throw appError('task.busyEdit', 'Agent đang chạy. Hãy chờ agent xong rồi mới sửa tệp.');
    if (!task.contents.has(path)) throw appError('workspace.fileGone', `${path} không còn trong worktree.`, { path });
    task.contents.set(path, content);
  }

  async composeRuns(picks: Pick[]): Promise<Composite> {
    if (!picks.length) throw appError('workspace.composeEmpty', 'Hãy chọn ít nhất một thay đổi để ghép.');
    const byPath = new Map<string, FileDiff>();
    for (const p of picks) {
      const file = this.task(p.runId).files.find((f) => f.path === p.path);
      const hunk = file?.hunks.find((h) => h.id === p.hunkId);
      if (!file || !hunk) throw appError('workspace.hunkChanged', 'Hunk đã thay đổi, không tồn tại hoặc có nội dung trùng lặp; hãy tải lại diff.');
      const into = byPath.get(p.path) ?? { ...file, hunks: [] };
      // Two hunks for the same lines cannot both apply, like `git apply` in the core.
      if (into.hunks.some((h) => h.oldStart === hunk.oldStart)) {
        throw appError('workspace.composeConflict', `Thay đổi ở ${p.path} không ghép được với các thay đổi đã chọn trước đó (trùng chỗ sửa). `, { path: p.path, detail: '' });
      }
      into.hunks = [...into.hunks, hunk];
      byPath.set(p.path, into);
    }
    const id = crypto.randomUUID();
    const files = [...byPath.values()];
    this.composites.set(id, files);
    return { id, files };
  }

  async checkComposite(id: string, command: string): Promise<CheckResult> {
    this.composite(id);
    if (!command.trim()) throw appError('workspace.emptyCommand', 'Hãy nhập lệnh kiểm tra, ví dụ npm test.');
    const failed = command.includes('fail');
    await new Promise((r) => setTimeout(r, 300));
    return {
      code: failed ? 1 : 0,
      output: `> ${command}\n${failed ? '✕ 1 test failed: tiêu đề sai' : '✓ 12 tests passed'}\n`,
      truncated: false,
      durationMs: 300,
    };
  }

  async applyComposite(id: string): Promise<number> {
    return this.composite(id).length;
  }

  async commitComposite(id: string, message: string): Promise<string> {
    this.composite(id);
    if (!message.trim()) throw appError('workspace.emptyCommitMessage', 'Hãy nhập nội dung commit.');
    return 'mix5678def1234';
  }

  async discardComposite(id: string): Promise<void> {
    this.composite(id);
    this.composites.delete(id);
  }

  private composite(id: string): FileDiff[] {
    const c = this.composites.get(id);
    if (!c) throw appError('workspace.compositeGone', 'Bản ghép không còn. Hãy tạo lại.');
    return c;
  }

  private task(runId: string): MockTask {
    const task = this.tasks.get(runId);
    if (!task) throw appError('unknown', 'Không tìm thấy worktree mô phỏng.');
    return task;
  }

  private later(runId: string, run: MockRun, partial: Partial<AgentEvent>, delay: number, effect?: () => void): void {
    run.timers.push(setTimeout(() => {
      effect?.();
      if (partial.kind === 'exit') { run.active = false; run.open = false; }
      if (partial.kind === 'turn_end') run.active = false;
      this.emit({ runId, agent: run.agent, kind: 'log', line: null, usage: null, code: null, data: null, atMs: Date.now(), ...partial });
    }, delay));
  }

  async stop(runId: string) {
    const run = this.runs.get(runId);
    if (!run || (!run.active && !run.open)) return;
    // Its subagents still working end with it, as in the core.
    for (const id of this.subagents.get(runId) ?? []) {
      const sub = this.runs.get(id);
      if (!sub?.active) continue;
      sub.timers.forEach(clearTimeout);
      sub.active = false;
      this.emit({ runId: id, agent: sub.agent, kind: 'exit', line: null, usage: null, code: null, data: { status: 'stopped' }, atMs: Date.now() });
    }
    run.timers.forEach(clearTimeout);
    run.active = false;
    run.open = false;
    this.emit({ runId, agent: run.agent, kind: 'exit', line: null, usage: null, code: null, data: null, atMs: Date.now() });
  }

  async listRuns(): Promise<StoredRun[]> {
    return [];
  }

  async accountLimits(): Promise<AccountLimits[]> {
    return [];
  }

  private readonly attached = new Map<string, string>();

  async saveAttachment(name: string, data: string): Promise<string> {
    const path = `/Users/you/Library/Application Support/tg-studio/attachments/${this.attached.size + 1}/${name}`;
    const type = /\.png$/i.test(name) ? 'image/png' : /\.jpe?g$/i.test(name) ? 'image/jpeg' : /\.gif$/i.test(name) ? 'image/gif' : /\.webp$/i.test(name) ? 'image/webp' : 'application/octet-stream';
    this.attached.set(path, `data:${type};base64,${data}`);
    return path;
  }

  async readAttachment(path: string): Promise<string> {
    const url = this.attached.get(path);
    if (!url?.startsWith('data:image/')) throw appError('system.attachmentMissing', 'Không tìm thấy tệp đính kèm.');
    return url;
  }

  private readonly backgrounds = new Map<string, { file: BackgroundFile; bytes: Uint8Array<ArrayBuffer> }>();

  async saveBackground(data: string): Promise<BackgroundFile> {
    let bytes: Uint8Array<ArrayBuffer>;
    try { bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)); } catch { throw appError('system.backgroundCorrupt', 'Tệp ảnh hỏng.'); }
    const head = String.fromCharCode(...bytes.slice(0, 12));
    const ext = head.startsWith('\x89PNG') ? 'png' : head.startsWith('\xFF\xD8\xFF') ? 'jpg' : head.startsWith('GIF8') ? 'gif' : head.startsWith('RIFF') && head.slice(8) === 'WEBP' ? 'webp' : null;
    if (!ext) throw appError('system.backgroundNotImage', 'Chỉ nhận ảnh PNG, JPEG, GIF hoặc WebP.');
    if (bytes.length > 20 * 1024 * 1024) throw appError('system.backgroundTooLarge', 'Ảnh quá lớn (tối đa 20 MB).');
    const file: BackgroundFile = { id: `${crypto.randomUUID().replaceAll('-', '')}.${ext}`, size: bytes.length, animated: ext === 'gif' || ext === 'webp' };
    this.backgrounds.set(file.id, { file, bytes });
    return file;
  }

  async listBackgrounds(): Promise<BackgroundFile[]> {
    return [...this.backgrounds.values()].map(b => b.file);
  }

  async readBackground(id: string): Promise<Blob> {
    const saved = this.backgrounds.get(id);
    if (!saved) throw appError('system.backgroundMissing', 'Không tìm thấy ảnh nền.');
    return new Blob([saved.bytes], { type: backgroundType(id) });
  }

  async deleteBackground(id: string): Promise<void> {
    if (!this.backgrounds.delete(id)) throw appError('system.backgroundMissing', 'Không tìm thấy ảnh nền.');
  }

  /** Sample accounts as in the mockup: Claude at work through cc-gateway, a tg-gateway, Codex for home. */
  private accounts: AccountsState = {
    accounts: [
      { id: 'c0ffee00c0ffee00c0ffee00c0ffee01', agent: 'claude', name: 'Công việc', kind: 'subscription', items: [], viaGateway: { url: 'https://cc-gateway.an.workers.dev', enabled: true }, createdAt: 1 },
      { id: 'c0ffee00c0ffee00c0ffee00c0ffee02', agent: 'claude', name: 'tg-gateway', kind: 'gateway', createdAt: 2, viaGateway: null, items: [
        { key: 'ANTHROPIC_BASE_URL', value: 'https://tg-gateway.an.workers.dev', secret: false, target: 'env' },
        { key: 'ANTHROPIC_AUTH_TOKEN', value: null, secret: true, target: 'env' },
        { key: 'ANTHROPIC_MODEL', value: 'claude-sonnet-4.5', secret: false, target: 'env' },
      ] },
      { id: 'c0ffee00c0ffee00c0ffee00c0ffee03', agent: 'codex', name: 'Cá nhân', kind: 'subscription', items: [], viaGateway: null, createdAt: 3 },
    ],
    active: { claude: 'c0ffee00c0ffee00c0ffee00c0ffee01' },
  };
  private readonly accountSecrets = new Map<string, string>([['c0ffee00c0ffee00c0ffee00c0ffee02/ANTHROPIC_AUTH_TOKEN', 'tgw_9f2c_mock_e81a'], ['c0ffee00c0ffee00c0ffee00c0ffee01/cc-token', 'cc_mock_token']]);
  private proxy: ProxySettings = { mode: 'off', url: '', username: '', noProxy: '', agents: ['claude', 'codex', 'gemini', 'kiro'], hasPassword: false, systemSupported: true };

  async listAccounts(): Promise<AccountsState> { return structuredClone(this.accounts); }

  async saveAccount(account: Account, secrets: Record<string, string>): Promise<Account> {
    const name = account.name.trim();
    if (!name || name.length > 40) throw appError('accounts.invalidName', 'Tên tài khoản cần từ 1 đến 40 ký tự.');
    const saved: Account = { ...account, name, id: this.accounts.accounts.some((a) => a.id === account.id) ? account.id : crypto.randomUUID().replaceAll('-', ''),
      items: account.items.map((i) => (i.secret ? { ...i, value: null } : i)), createdAt: account.createdAt || Date.now() };
    for (const [k, v] of Object.entries(secrets)) if (v) this.accountSecrets.set(`${saved.id}/${k}`, v);
    const at = this.accounts.accounts.findIndex((a) => a.id === saved.id);
    if (at >= 0) this.accounts.accounts[at] = saved; else this.accounts.accounts.push(saved);
    return structuredClone(saved);
  }

  async deleteAccount(id: string): Promise<void> {
    if (!this.accounts.accounts.some((a) => a.id === id)) throw appError('accounts.notFound', 'Không tìm thấy tài khoản.');
    this.accounts.accounts = this.accounts.accounts.filter((a) => a.id !== id);
    for (const [agent, active] of Object.entries(this.accounts.active)) if (active === id) delete this.accounts.active[agent as AgentId];
    if (this.accounts.gateway === id) this.accounts.gateway = null;
  }

  async setActiveAccount(agent: AgentId, id: string): Promise<AccountsState> {
    if (id === 'default') delete this.accounts.active[agent];
    else if (this.accounts.accounts.some((a) => a.id === id && a.agent === agent)) this.accounts.active[agent] = id;
    else throw appError('accounts.notFound', 'Không tìm thấy tài khoản.');
    return this.listAccounts();
  }

  async setGatewayRoute(id: string | null): Promise<AccountsState> {
    if (id && !this.accounts.accounts.some((a) => a.id === id && a.agent === 'claude' && a.kind === 'gateway')) throw appError('accounts.notFound', 'Không tìm thấy tài khoản.');
    this.accounts.gateway = id;
    return this.listAccounts();
  }

  async revealAccountSecret(id: string, key: string): Promise<string> { return this.accountSecrets.get(`${id}/${key}`) ?? ''; }

  async accountInfo(id: string): Promise<AccountInfo> {
    const samples: Record<string, AccountInfo> = {
      'default:claude': { loggedIn: true, email: 'an.ng@gmail.com', plan: 'pro', method: 'claude.ai' },
      'default:codex': { loggedIn: true, email: 'an.nguyen@congty.vn', plan: 'team', method: 'chatgpt' },
      c0ffee00c0ffee00c0ffee00c0ffee01: { loggedIn: true, email: 'an.nguyen@congty.vn', plan: 'max_5x', method: 'claude.ai' },
      c0ffee00c0ffee00c0ffee00c0ffee03: { loggedIn: true, email: 'an.ng@gmail.com', plan: 'plus', method: 'chatgpt' },
    };
    if (this.signedOut.has(id)) return { loggedIn: false, email: null, plan: null, method: null };
    const since = this.loginStarted.get(id);
    if (!samples[id] && since && Date.now() - since > 6000) return { loggedIn: true, email: 'an.dev@studio.example', plan: 'max_5x', method: 'claude.ai' };
    return samples[id] ?? { loggedIn: false, email: null, plan: null, method: null };
  }

  /** A new account "signs in" a few seconds after its login opens, so the flow can be walked. */
  private readonly loginStarted = new Map<string, number>();
  private readonly signedOut = new Set<string>();

  async signOut(id: string): Promise<void> {
    if (this.accounts.accounts.some((a) => a.id === id && a.kind !== 'subscription')) throw appError('accounts.signOutUnsupported', 'Tài khoản này không đăng nhập bằng gói, không có gì để đăng xuất.');
    this.signedOut.add(id);
  }

  async accountUsage(id: string): Promise<LimitWindow[] | null> {
    const at = (h: number) => Date.now() + h * 3_600_000;
    const usage: Record<string, [number, number]> = { 'default:claude': [0.86, 0.51], c0ffee00c0ffee00c0ffee00c0ffee01: [0.42, 0.18], 'default:codex': [0.12, 0.34], c0ffee00c0ffee00c0ffee00c0ffee03: [0, 0.72] };
    const u = usage[id];
    return u ? [{ id: 'five_hour', utilization: u[0], resetsAt: at(3), status: null }, { id: 'seven_day', utilization: u[1], resetsAt: at(90), status: null }] : null;
  }

  async startLogin(id: string, cols: number, rows: number): Promise<TerminalInfo> {
    const info = await this.terminalOpen(`login:${id}`, '/tmp', cols, rows);
    this.loginStarted.set(id, Date.now());
    this.signedOut.delete(id);
    const device = this.accounts.accounts.find((a) => a.id === id)?.agent === 'codex' && this.loginBrowser.mode !== 'default';
    const text = device
      ? '1. Open this link in your browser and sign in\r\n   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m\r\n\r\n2. Enter this one-time code\r\n   \x1b[94mMOCK-1234\x1b[0m\r\n'
      : 'Mở trình duyệt để đăng nhập…\r\n';
    setTimeout(() => this.outputHandlers.forEach((h) => h(info.id, text)), 300);
    return info;
  }

  async codexApiLogin(): Promise<void> {}

  async importClaudeSettings(): Promise<string> {
    return JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://tg-gateway.an.workers.dev', ANTHROPIC_AUTH_TOKEN: 'tgw_9f2c_mock_e81a', ANTHROPIC_MODEL: 'claude-sonnet-4-5' } }, null, 2);
  }

  private loginBrowser: LoginBrowser = { mode: 'profile', browser: 'chrome' };
  private readonly browsers = [{ id: 'chrome', name: 'Google Chrome' }, { id: 'firefox', name: 'Firefox' }];
  async getLoginBrowser(): Promise<LoginBrowserState> { return { settings: { ...this.loginBrowser }, browsers: this.browsers }; }
  async setLoginBrowser(settings: LoginBrowser): Promise<LoginBrowserState> {
    if (settings.mode !== 'default' && !this.browsers.some((b) => b.id === settings.browser)) {
      throw appError('accounts.browserMissing', `Không thấy trình duyệt ${settings.browser ?? ''} trên máy.`, { browser: settings.browser ?? '' });
    }
    this.loginBrowser = { ...settings };
    return this.getLoginBrowser();
  }

  private idleMinutes = 30;
  async getIdleLimit(): Promise<number> { return this.idleMinutes; }
  async setIdleLimit(minutes: number): Promise<number> {
    if (![5, 15, 30, 60, 0].includes(minutes)) throw appError('sessions.badIdleLimit', `Thời gian tự đóng không hợp lệ: ${minutes} phút`, { minutes });
    return (this.idleMinutes = minutes);
  }
  async getProxy(): Promise<ProxySettings> { return structuredClone(this.proxy); }

  private proxies: ProxyEntry[] = [
    { id: 'office', name: 'Office proxy', url: 'http://proxy.corp.local:3128', username: 'an', noProxy: '', hasPassword: true, tested: true },
    { id: 'home', name: 'Home SOCKS', url: 'socks5://127.0.0.1:1080', username: '', noProxy: '', hasPassword: false, tested: null },
  ];

  async listProxies(): Promise<ProxyEntry[]> { return structuredClone(this.proxies); }

  async saveProxyEntry(entry: ProxyEntry, password?: string): Promise<ProxyEntry[]> {
    if (!/^(https?|socks5h?):\/\/\S+$/i.test(entry.url.trim())) throw appError('proxy.invalidUrl', 'Địa chỉ proxy không hợp lệ: {url}', { url: entry.url });
    const old = this.proxies.find((p) => p.id === entry.id);
    const next: ProxyEntry = { ...entry, id: old ? entry.id : `p${Date.now()}`, name: entry.name.trim() || new URL(entry.url).hostname,
      hasPassword: password === undefined ? !!old?.hasPassword : password !== '', tested: old && old.url === entry.url && password === undefined ? old.tested : null };
    this.proxies = old ? this.proxies.map((p) => (p.id === next.id ? next : p)) : [...this.proxies, next];
    if (this.proxy.active === next.id) this.proxy = { ...this.proxy, url: next.url, username: next.username, noProxy: next.noProxy, hasPassword: next.hasPassword };
    return structuredClone(this.proxies);
  }

  async deleteProxyEntry(id: string): Promise<ProxyEntry[]> {
    this.proxies = this.proxies.filter((p) => p.id !== id);
    const routes = Object.fromEntries(Object.entries(this.proxy.routes ?? {}).filter(([, r]) => r !== id));
    this.proxy = this.withRoutes(routes);
    return structuredClone(this.proxies);
  }

  async useProxy(id: string | null): Promise<ProxySettings> {
    const e = id ? this.proxies.find((p) => p.id === id) : null;
    if (id && !e) throw appError('proxy.notFound', 'Không tìm thấy proxy.');
    this.proxy = this.withRoutes(e ? { claude: e.id, codex: e.id, gemini: e.id, kiro: e.id } : {});
    return structuredClone(this.proxy);
  }

  async useProxyFor(agent: AgentId, id: string | null): Promise<ProxySettings> {
    if (id && !this.proxies.some((p) => p.id === id)) throw appError('proxy.notFound', 'Không tìm thấy proxy.');
    const routes: Partial<Record<AgentId, string>> = this.proxy.mode === 'manual' ? { ...this.proxy.routes } : {};
    if (id) routes[agent] = id;
    else delete routes[agent];
    this.proxy = this.withRoutes(routes);
    return structuredClone(this.proxy);
  }

  /** As `with_routes` in proxy.rs: Manual over the routes, Off when every agent goes direct. */
  private withRoutes(routes: Partial<Record<AgentId, string>>): ProxySettings {
    const first = this.proxies.find((p) => p.id === Object.values(routes)[0]);
    if (!first) return { ...this.proxy, mode: 'off', active: null, url: '', routes: {} };
    return { ...this.proxy, mode: 'manual', active: first.id, url: first.url, username: first.username, noProxy: first.noProxy, hasPassword: first.hasPassword, agents: Object.keys(routes) as AgentId[], routes };
  }

  async testProxyEntry(id: string): Promise<ConnTest> {
    const ok = !id.startsWith('home');
    this.proxies = this.proxies.map((p) => (p.id === id ? { ...p, tested: ok } : p));
    return ok ? { ok, status: 401, ms: 182 } : { ok, status: 407, ms: 64 };
  }

  async saveProxy(settings: ProxySettings, password?: string): Promise<ProxySettings> {
    if (settings.mode === 'manual' && !/^(https?|socks5h?):\/\/\S+$/i.test(settings.url.trim())) throw appError('proxy.invalidUrl', 'Địa chỉ proxy không hợp lệ: {url}', { url: settings.url });
    this.proxy = { ...settings, hasPassword: password === undefined ? this.proxy.hasPassword : password !== '', systemSupported: true };
    return structuredClone(this.proxy);
  }

  async testConnection(agent: AgentId): Promise<ConnTest> {
    if (agent === 'kiro' && this.proxy.mode === 'manual' && this.proxy.routes?.kiro) return { ok: false, status: 407, ms: 96 };
    return { ok: true, status: 200, ms: agent === 'claude' ? 182 : 240 };
  }

  async gatewayModels(): Promise<GatewayModel[]> {
    return [
      { id: 'claude-sonnet-4.5', route: 'kiro' }, { id: 'claude-opus-4.5', route: 'kiro' }, { id: 'claude-haiku-4.5', route: 'kiro' },
      { id: 'anthropic/claude-sonnet-5-5', route: 'anthropic' }, { id: 'anthropic/claude-opus-5-5', route: 'anthropic' },
      { id: 'openrouter/deepseek/deepseek-chat-v3.1', route: 'openrouter' },
    ];
  }

  async appVersion(): Promise<AppVersion> {
    return { version: APP_VERSION, commit: 'mock', builtAt: Date.now() };
  }

  async latestVersion(): Promise<LatestVersion> {
    return { latest: APP_VERSION, newer: false };
  }

  /** Plausible numbers: the app, one process tree per live run, and a stray probe. */
  async resourceUsage(): Promise<ResourceReport> {
    const mb = 1024 * 1024;
    const wobble = () => 0.9 + Math.random() * 0.2;
    const proc = (pid: number, parent: number | null, name: string, memory: number, cpu: number): ProcStat =>
      ({ pid, parent, name, memory: Math.round(memory * mb * wobble()), cpu: Math.round(cpu * wobble() * 10) / 10 });
    const group = (kind: UsageGroup['kind'], runId: string | null, processes: ProcStat[]): UsageGroup =>
      ({ kind, runId, processes, memory: processes.reduce((s, p) => s + p.memory, 0), cpu: processes.reduce((s, p) => s + p.cpu, 0) });
    const groups: UsageGroup[] = [group('app', null, [proc(100, null, 'tg-studio', 104, 0.3)])];
    let pid = 200;
    for (const [id, run] of this.runs) {
      if (!run.active && !run.open) continue;
      const root = pid++;
      const cli = run.agent === 'codex' ? 'codex-acp' : run.agent === 'claude' ? 'claude' : `${run.agent}-cli`;
      groups.push(group('run', id, [proc(root, 100, cli, 240, run.active ? 6 : 0.2), proc(pid++, root, 'node (MCP)', 88, 0)]));
    }
    groups.push(group('other', null, [proc(900, 100, 'claude-agent-acp', 70, 0)]));
    return { at: Date.now(), cores: 8, webview: false, groups,
      memory: groups.reduce((s, g) => s + g.memory, 0), cpu: groups.reduce((s, g) => s + g.cpu, 0) };
  }

  async killProcess(_pid: number): Promise<void> {}

  async refreshContext(runId: string): Promise<void> {
    const run = this.runs.get(runId);
    if (run) this.emit(this.contextEvent(runId, run.agent));
  }

  private readonly contextReads = new Map<string, number>();

  /** Each reading of a run adds a little (one turn's worth), so "since last update" has something to show. */
  private contextEvent(runId: string, agent: AgentId): AgentEvent {
    const n = this.contextReads.get(runId) ?? 0;
    this.contextReads.set(runId, n + 1);
    const grown = n * 3_100;
    const used = 36_800 + grown;
    const base = { used, size: 200_000, percent: Math.round((used / 200_000) * 1000) / 10, source: agent === 'claude' ? 'claude' : 'acp' };
    const data = agent !== 'claude' ? base : {
      ...base,
      categories: [
        { id: 'messages', name: 'Messages', tokens: 15_100 + grown, kind: 'used' },
        { id: 'mcp_tools', name: 'MCP tools', tokens: 2_100, kind: 'used' },
        { id: 'memory_files', name: 'Memory files', tokens: 1_300, kind: 'used' },
        { id: 'system_tools', name: 'System tools', tokens: 8_900, kind: 'used' },
        { id: 'skills', name: 'Skills', tokens: 2_400, kind: 'used' },
        { id: 'system_prompt', name: 'System prompt', tokens: 6_300, kind: 'used' },
        { id: 'mcp_instructions', name: 'MCP server instructions', tokens: 700, kind: 'used' },
        { id: 'autocompact_buffer', name: 'Autocompact buffer', tokens: 20_000, kind: 'buffer' },
        { id: 'free_space', name: 'Free space', tokens: 200_000 - used - 20_000, kind: 'free' },
        { id: 'system_tools_deferred', name: 'System tools (deferred)', tokens: 25_000, kind: 'deferred' },
        { id: 'mcp_tools_deferred', name: 'MCP tools (deferred)', tokens: 1_300, kind: 'deferred' },
      ],
      memoryFiles: [{ path: 'CLAUDE.md', tokens: 900 }, { path: '~/.claude/CLAUDE.md', tokens: 400 }],
      mcpTools: [{ server: 'tg-bridge', count: 3, tokens: 2_100 }],
      autoCompactAt: 180_000,
    };
    return { runId, agent, kind: 'context', line: null, usage: null, code: null, atMs: Date.now(), data };
  }

  async refreshClaudeLimits(): Promise<AccountLimits | null> {
    const hour = 3_600_000;
    return {
      agent: 'claude',
      at: Date.now(),
      windows: [
        { id: 'five_hour', utilization: 0.08, resetsAt: Date.now() + 3 * hour, status: null },
        { id: 'seven_day', utilization: 0.18, resetsAt: Date.now() + 40 * hour, status: null },
      ],
    };
  }

  async refreshKiroLimits(): Promise<AccountLimits | null> {
    const next = new Date();
    next.setMonth(next.getMonth() + 1, 1);
    next.setHours(0, 0, 0, 0);
    return {
      agent: 'kiro',
      at: Date.now(),
      windows: [{ id: 'monthly', utilization: 334.17 / 2000, resetsAt: next.getTime(), status: null, used: 334.17, limit: 2000, plan: 'Kiro Pro+' }],
    };
  }

  /** Two weeks of plausible history plus this session's runs. */
  async usageReport(since: number): Promise<UsageRow[]> {
    const day = 86_400_000;
    const start = new Date();
    start.setHours(9, 0, 0, 0);
    const history: UsageRow[] = [];
    let seed = 7;
    const rand = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
    for (let d = 1; d <= 20; d++) {
      for (const agent of ['claude', 'codex', 'gemini'] as AgentId[]) {
        const n = Math.floor(rand() * 3);
        for (let i = 0; i < n; i++) {
          const startedAt = start.getTime() - d * day + i * 3_600_000;
          const input = 2000 + Math.round(rand() * 9000);
          history.push({
            id: `hist-${d}-${agent}-${i}`, agent, prompt: ['Sửa lỗi đăng nhập', 'Thêm test', 'Đổi tên biến', 'Viết README'][i % 4],
            startedAt, endedAt: startedAt + 90_000, status: 'done', group: null,
            usage: { inputTokens: input, cachedInputTokens: input * 6, outputTokens: Math.round(input / 4),
              costUsd: agent === 'claude' ? Math.round(input * 0.00003 * 100) / 100 : null, source: agent === 'claude' ? 'reported' : 'tokens', cumulative: true },
          });
        }
      }
    }
    return [...this.ledger.values(), ...history].filter((r) => r.startedAt >= since).sort((a, b) => b.startedAt - a.startedAt);
  }

  async listPrices(): Promise<PriceRow[]> {
    return [...this.prices];
  }

  async addPrice(price: PriceRow): Promise<void> {
    if ([price.input, price.cachedInput, price.output, price.cacheWrite].some((v) => v !== null && v !== undefined && (!Number.isFinite(v) || v < 0))) throw appError('usage.invalidPrice', 'Giá phải là số không âm.');
    const row = { ...price, model: (price.model ?? '').trim(), cacheWrite: price.cacheWrite ?? null };
    this.prices = [...this.prices.filter((p) => !(p.agent === row.agent && p.model === row.model && p.fromMs === row.fromMs)), row];
  }

  async getSetting(key: SettingKey): Promise<string | null> {
    return this.settings.get(key) ?? null;
  }

  async bridgeNotes(runId: string): Promise<BridgeNote[]> {
    const run = this.runs.get(runId);
    return run ? [{ topic: 'plan', agent: run.agent, at: Date.now() - 60_000, text: '1. Đọc app.ts\n2. Đổi tiêu đề\n3. Chạy test' }] : [];
  }

  async setSetting(key: SettingKey, value: string): Promise<void> {
    JSON.parse(value);
    this.settings.set(key, value);
  }

  async diagnostics(): Promise<Record<string, unknown>> {
    return {
      app: { name: 'TG Studio', version: 'mock' }, os: { family: 'browser', arch: 'n/a' }, generatedAt: Date.now(),
      agents: await this.detectAgents(), runs: [...this.ledger.values()].slice(0, 30), mcpServers: this.mcp.map((s) => ({ name: s.name, transport: s.transport, agents: s.agents })),
    };
  }

  async pathReport(): Promise<PathReport> {
    const at = Date.now() - 60_000;
    return {
      shell: '/bin/zsh', outcome: 'shell', millis: 2300,
      entries: [
        { dir: '/opt/homebrew/bin', source: 'zsh -il' }, { dir: '~/.nvm/versions/node/v22.11.0/bin', source: 'bash -il' }, { dir: '~/.local/bin', source: 'known' },
        { dir: '/usr/local/bin', source: 'zsh -il' }, { dir: '~/.bun/bin', source: 'known' }, { dir: '/usr/bin', source: 'system' },
      ],
      log: [
        { at, text: 'login_path: zsh -ilc → 9 dirs (2.3 s)', tone: 'info' },
        { at, text: 'login_path: bash -ilc → 7 dirs (1.1 s)', tone: 'info' },
        { at: at + 1000, text: 'which claude → ~/.local/bin/claude', tone: 'ok' },
        { at: at + 1000, text: 'which codex → ~/.nvm/versions/node/v22.11.0/bin/codex', tone: 'ok' },
        { at: at + 1000, text: 'which gemini → /opt/homebrew/bin/gemini', tone: 'ok' },
        { at: at + 1000, text: 'which kiro-cli → not found', tone: 'warn' },
      ],
    };
  }

  async listMcpServers(): Promise<McpServer[]> {
    return this.mcp.map((s) => ({ ...s }));
  }

  /** Same rules as mcp.rs `validate`. */
  async saveMcpServer(server: McpServer): Promise<McpServer> {
    const s = { ...server, id: server.id || crypto.randomUUID() };
    if (!/^[A-Za-z0-9_-]+$/.test(s.name)) throw appError('integrations.mcpBadName', 'Tên server chỉ gồm chữ, số, - và _.');
    if (this.mcp.some((o) => o.id !== s.id && o.name === s.name)) throw appError('integrations.mcpDuplicate', `Đã có server tên ${s.name}.`, { name: s.name });
    if (s.transport === 'stdio' && !s.command?.trim()) throw appError('integrations.mcpStdioCommand', 'Server stdio cần lệnh chạy.');
    if (s.transport === 'http' && !/^https?:\/\//.test(s.url ?? '')) throw appError('integrations.mcpHttpUrl', 'Server http cần URL bắt đầu bằng http:// hoặc https://.');
    this.mcp = this.mcp.some((o) => o.id === s.id) ? this.mcp.map((o) => (o.id === s.id ? s : o)) : [...this.mcp, s];
    return { ...s };
  }

  async deleteMcpServer(id: string): Promise<void> {
    this.mcp = this.mcp.filter((s) => s.id !== id);
  }

  async testMcpServer(id: string): Promise<McpServer> {
    const s = this.mcp.find((x) => x.id === id);
    if (!s) throw appError('integrations.mcpNotFound', 'Không tìm thấy server.');
    const bad = /postgres|missing/.test(s.name);
    const tested = bad ? { ok: false, tools: [], error: 'could not reach localhost:5432', at: Date.now() }
      : { ok: true, tools: ['create_issue', 'create_pull_request', 'get_file_contents', 'list_commits', 'search_code'], error: null, at: Date.now() };
    const next = { ...s, tested };
    this.mcp = this.mcp.map((x) => (x.id === id ? next : x));
    return next;
  }

  async listSkills(): Promise<Skill[]> {
    return [...this.skills.values()].map(parseSkill).sort((a, b) => a.name.localeCompare(b.name));
  }

  async saveSkill(content: string): Promise<Skill> {
    const skill = parseSkill(content);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(skill.name)) throw appError('integrations.skillBadName', 'name chỉ gồm chữ thường, số và -, tối đa 64 ký tự.');
    this.skills.set(skill.name, content);
    return skill;
  }

  async deleteSkill(name: string): Promise<void> {
    this.skills.delete(name);
  }

  async skillTargets(name: string, repo: string | null, agent: AgentId): Promise<SkillTarget[]> {
    const content = this.skills.get(name);
    if (content === undefined) throw appError('integrations.skillNotInLibrary', 'Không có skill này trong thư viện.');
    const dir = { claude: '.claude/skills', codex: '.agents/skills', kiro: '.kiro/skills' }[agent as string];
    if (!dir) throw appError('integrations.skillAgentUnsupported', `Chưa hỗ trợ cài skill cho ${agent}.`, { agent });
    const where = (scope: 'project' | 'user') => (scope === 'project' ? `${repo}/${dir}/${name}/SKILL.md` : `~/${dir}/${name}/SKILL.md`);
    const scopes = [...(repo ? (['project'] as const) : []), ...(agent === 'codex' ? [] : (['user'] as const))];
    return scopes.map((scope) => {
      const existing = this.installed.get(where(scope));
      return { scope, path: where(scope), state: existing === undefined ? 'missing' : existing === content ? 'same' : 'different' };
    });
  }

  async importSkill(agent: AgentId, name: string, _scope: 'project' | 'user', _repo: string | null): Promise<Skill> {
    if (this.skills.has(name)) throw appError('integrations.skillInLibrary', `Thư viện đã có skill ${name}.`, { name });
    const description = mockCommands(agent).find((c) => c.name.replace(/^[/$]/, '') === name)?.description ?? name;
    return this.saveSkill(`---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`);
  }

  /** The mock folder holds a skill named after its last path part. */
  async importSkillFolder(path: string): Promise<Skill> {
    const name = path.split(/[\\/]/).filter(Boolean).pop()?.toLowerCase().replace(/[^a-z0-9-]/g, '-') ?? '';
    if (path.includes('missing')) throw appError('integrations.skillReadFailed', `Không đọc được ${path}/SKILL.md`, { path: path + '/SKILL.md', detail: 'not found' });
    if (this.skills.has(name)) throw appError('integrations.skillInLibrary', `Thư viện đã có skill ${name}.`, { name });
    return this.saveSkill(`---\nname: ${name}\ndescription: Imported from ${path}.\n---\n\n# ${name}\n`);
  }

  async installSkill(name: string, scope: 'project' | 'user', repo: string | null, agent: AgentId): Promise<SkillInstalled> {
    const target = (await this.skillTargets(name, repo, agent)).find((t) => t.scope === scope);
    if (!target) throw appError('integrations.skillNeedsRepo', 'Chọn một repo Git để cài ở mức project.');
    this.installed.set(target.path, this.skills.get(name)!);
    return { path: target.path, backup: target.state === 'different' ? `${target.path}.bak-${Date.now()}` : null };
  }

  async saveExport(name: string, content: string): Promise<string> {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return `Downloads/${name}`;
  }

  // A pretend shell: echoes what is typed and answers each line with a prompt.
  private shells = new Map<string, { id: string; cwd: string; line: string }>();
  private outputHandlers: ((id: string, data: string) => void)[] = [];
  private exitHandlers: ((id: string, code: number | null) => void)[] = [];
  private commandHandlers: ((e: TerminalCommand) => void)[] = [];
  /** Shells with a command still running (`npm run dev`), stopped by ⌃C. */
  private runningCmd = new Set<string>();

  private projectHooks = new Map<string, ProjectSettings>();
  /** Checks run per run, so a prompt naming "failcheck" fails once and then passes. */
  private checkCounts = new Map<string, number>();

  async projectSettings(root: string): Promise<ProjectSettings> {
    return this.projectHooks.get(root) ?? { setup: '', check: '', autoFix: true, maxFixRounds: 2, checkOn: true };
  }

  async setProjectSettings(root: string, s: ProjectSettings): Promise<void> {
    this.projectHooks.set(root, { ...s, maxFixRounds: Math.min(5, Math.max(1, Math.round(s.maxFixRounds))) });
  }

  async runProjectCheck(runId: string): Promise<CheckResult | null> {
    const run = this.runs.get(runId);
    const check = [...this.projectHooks.values()][0]?.check ?? '';
    if (!check.trim()) return null;
    const n = (this.checkCounts.get(runId) ?? 0) + 1;
    this.checkCounts.set(runId, n);
    await new Promise((r) => setTimeout(r, 300));
    const fail = !!run?.prompt?.includes('failcheck') && n === 1;
    return fail
      ? { code: 1, output: 'FAIL src/app/app.spec.ts\n  ✕ hiện tiêu đề (12 ms)\nTests: 1 failed, 8 passed', truncated: false, durationMs: 800 }
      : { code: 0, output: 'Tests: 9 passed', truncated: false, durationMs: 800 };
  }

  async runDir(runId: string): Promise<string> {
    const run = this.tasks.get(runId);
    if (!run) throw appError('task.draftMissing', 'Không tìm thấy bản nháp của lượt chạy.', { detail: runId });
    return `/mock/.tg/worktrees/${runId}`;
  }

  async terminalOpen(key: string, cwd: string, _cols?: number, _rows?: number): Promise<TerminalInfo> {
    const open = this.shells.get(key);
    if (open) return { id: open.id, shell: 'zsh', cwd: open.cwd, fresh: false };
    const id = crypto.randomUUID();
    this.shells.set(key, { id, cwd, line: '' });
    setTimeout(() => this.outputHandlers.forEach((h) => h(id, `Shell mô phỏng ở ${cwd}\r\n$ `)));
    return { id, shell: 'zsh', cwd, fresh: true };
  }

  async terminalWrite(id: string, data: string): Promise<void> {
    const shell = [...this.shells.values()].find((s) => s.id === id);
    if (!shell) throw appError('system.terminalClosed', 'Terminal đã đóng.');
    const out = (text: string) => this.outputHandlers.forEach((h) => h(id, text));
    for (const ch of data) {
      if (ch === '\r') {
        const cmd = shell.line.trim();
        shell.line = '';
        if (cmd === 'exit') {
          for (const [k, s] of this.shells) if (s.id === id) this.shells.delete(k);
          out('\r\n');
          this.exitHandlers.forEach((h) => h(id, 0));
          return;
        }
        if (!cmd) { out('\r\n$ '); continue; }
        // Command blocks like a shell with the integration: tests fail, a dev server keeps running.
        const mark = (e: Omit<TerminalCommand, 'id'>) => this.commandHandlers.forEach((h) => h({ id, ...e }));
        mark({ kind: 'start', command: cmd, code: null, output: null });
        if (/\bdev\b|\bserve\b/.test(cmd)) {
          this.runningCmd.add(id);
          out('\r\n  ➜  Local:   http://localhost:4200/\r\n  ✔ Compiled · watching for changes\r\n');
          continue;
        }
        const failed = /test|fail|false/.test(cmd);
        const output = failed ? '✓ delegations.spec.ts (9 tests)\n✗ agent-window.spec.ts (14 tests | 2 failed)\n  → Esc closes the window before stopping the agent' : `(mô phỏng) ${cmd}`;
        out(`\r\n${output.replace(/\n/g, '\r\n')}\r\n$ `);
        setTimeout(() => mark({ kind: 'end', command: null, code: failed ? 1 : 0, output }), failed ? 600 : 50);
      } else if (ch === '\u0003') {
        shell.line = '';
        out('^C\r\n$ ');
        if (this.runningCmd.delete(id)) this.commandHandlers.forEach((h) => h({ id, kind: 'end', command: null, code: 130, output: '' }));
      } else if (ch === '\u007f') {
        if (shell.line) { shell.line = shell.line.slice(0, -1); out('\b \b'); }
      } else {
        shell.line += ch;
        out(ch);
      }
    }
  }

  async terminalResize(): Promise<void> {}

  async terminalClose(id: string): Promise<void> {
    for (const [k, s] of this.shells) if (s.id === id) this.shells.delete(k);
  }

  async onTerminalOutput(handler: (id: string, data: string) => void): Promise<Unlisten> {
    this.outputHandlers.push(handler);
    return () => (this.outputHandlers = this.outputHandlers.filter((h) => h !== handler));
  }

  async onTerminalExit(handler: (id: string, code: number | null) => void): Promise<Unlisten> {
    this.exitHandlers.push(handler);
    return () => (this.exitHandlers = this.exitHandlers.filter((h) => h !== handler));
  }

  async onTerminalCommand(handler: (e: TerminalCommand) => void): Promise<Unlisten> {
    this.commandHandlers.push(handler);
    return () => (this.commandHandlers = this.commandHandlers.filter((h) => h !== handler));
  }

  async onEvent(handler: (e: AgentEvent) => void): Promise<Unlisten> {
    this.handlers.push(handler);
    return () => (this.handlers = this.handlers.filter((h) => h !== handler));
  }

  private emit(e: AgentEvent) {
    const row = this.ledger.get(e.runId) ?? { id: e.runId, agent: e.agent, prompt: this.runs.get(e.runId)?.prompt ?? '', startedAt: e.atMs, endedAt: null, status: 'running' as const, group: null, usage: null };
    if (e.kind === 'usage' && e.usage) row.usage = e.usage;
    if (e.kind === 'exit') {
      row.endedAt = e.atMs;
      row.status = e.code === 0 ? 'done' : 'stopped';
    }
    this.ledger.set(e.runId, row);
    this.handlers.forEach((h) => h(e));
  }
}

/** Same rules as skills.rs `front_matter`. */

/** What the mock asks to approve: `npm test`, or (boards `ApprovalEdit`) a file edit or an MCP tool when the request says so. */
function mockToolCall(prompt: string, root: string): JsonValue {
  if (/mcp/i.test(prompt)) {
    return { title: 'mcp__github__create_pull_request', kind: 'other', rawInput: { title: 'Fix login redirect loop', head: 'fix-login', base: 'main', draft: true },
      _meta: { claudeCode: { toolName: 'mcp__github__create_pull_request' } } };
  }
  if (/sửa tệp|edit a file/i.test(prompt)) {
    return { title: 'Edit src/app/app.ts', kind: 'edit', content: [{ type: 'diff', path: `${root}/src/app/app.ts`,
      oldText: "  protected readonly title = 'tg-studio';", newText: "  protected readonly title = signal('TG Studio');\n  protected readonly subtitle = 'Agents, side by side';" }] };
  }
  return { title: 'npm test', kind: 'execute', rawInput: { command: 'npm test' } };
}

/** A small picture for any image path in mock mode. */
function mockImage(path: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" rx="14" fill="#D97757"/><text x="160" y="108" font-size="16" text-anchor="middle" fill="#fff">${path.replace(/[<&>"]/g, '')}</text></svg>`;
  return `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;
}
