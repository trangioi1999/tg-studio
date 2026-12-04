import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { AgentBackend } from '../../core/backend';
import { AgentsService } from '../../services/agents/agents.service';
import { WorkspaceService } from '../../services/workspace.service';
import { AgentCommand, AgentId, McpServer } from '../../core/protocol';
import { Integrations } from './integrations';
import { setLang } from '../../i18n/translate';

const server: McpServer = {
  id: 'one',
  name: 'github',
  transport: 'stdio',
  command: 'npx',
  args: ['-y', 'server'],
  env: [{ name: 'TOKEN', value: 'old=secret' }],
  headers: [],
  url: null,
  agents: ['claude'],
  enabled: true,
  projects: [],
  tested: null,
};
const command = (name: string, source: AgentCommand['source'] = 'user', plugin: string | null = null): AgentCommand => ({
  name,
  description: 'Mô tả từ agent',
  kind: 'skill',
  source,
  plugin,
  hint: null,
  insert: name + ' ',
});

async function setup() {
  const backend = {
    getSetting: vi.fn().mockResolvedValue(null),
    listMcpServers: vi.fn().mockResolvedValue([server]),
    listSkills: vi
      .fn()
      .mockResolvedValue([{ name: 'review', description: 'Mô tả thư viện', content: 'skill' }]),
    skillTargets: vi
      .fn()
      .mockImplementation(async (_name: string, _repo: string | null, agent: AgentId) => [
        { scope: 'user', path: `/${agent}/skills/review`, state: agent === 'kiro' ? 'missing' : 'same' },
      ]),
    installSkill: vi.fn().mockResolvedValue({ path: '/kiro/skills/review/SKILL.md', backup: null }),
    importSkill: vi.fn().mockResolvedValue({ name: 'extra', description: 'x', content: 'x' }),
    saveMcpServer: vi.fn().mockImplementation(async (s: McpServer) => s),
    deleteMcpServer: vi.fn().mockResolvedValue(undefined),
    testMcpServer: vi.fn().mockImplementation(async () => ({ ...server, tested: { ok: true, tools: ['a', 'b'], error: null, at: 1 } })),
    pickFolder: vi.fn().mockResolvedValue('/picked/deploy'),
    importSkillFolder: vi.fn().mockResolvedValue({ name: 'deploy', description: 'x', content: 'x' }),
  };
  TestBed.configureTestingModule({
    providers: [
      { provide: AgentBackend, useValue: backend },
      {
        provide: WorkspaceService,
        useValue: { repo: signal(null), folder: signal('/demo/my project') },
      },
      {
        provide: AgentsService,
        useValue: {
          agents: signal([
            { id: 'claude', path: '/claude' },
            { id: 'codex', path: '/codex' },
            { id: 'gemini', path: '/gemini' },
            { id: 'kiro', path: '/kiro' },
          ]),
          commandsFor: (a: AgentId) =>
            a === 'claude'
              ? [command('review'), command('extra'), command('superpowers:plans', 'plugin', 'superpowers')]
              : a === 'codex'
                ? [command('$review'), command('$extra')]
                : [command('extra', 'project')],
          loadCommands: vi.fn().mockResolvedValue(undefined),
          invalidateCommands: vi.fn(),
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(Integrations);
  fixture.detectChanges();
  await vi.waitFor(() => expect(backend.skillTargets).toHaveBeenCalled());
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const click = (text: string, within: HTMLElement = root) => {
    const button = [...within.querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === text,
    );
    expect(button, text).toBeTruthy();
    button!.click();
    fixture.detectChanges();
  };
  return { backend, fixture, root, click };
}

describe('Integrations', () => {
  it('shows one chip per agent with skills grouped by where they come from, as cards', async () => {
    const { fixture, root } = await setup();
    root.querySelector<HTMLButtonElement>('#conn-skills-tab')!.click();
    fixture.detectChanges();
    expect(root.querySelector('#conn-skills-tab')!.textContent!.trim()).toBe('Skill · 6');
    const chips = [...root.querySelectorAll('.cn-chip')].map((b) => b.textContent!.replace(/\s+/g, ' ').trim());
    // Gemini has no skill folder, so no chip.
    expect(chips).toEqual(['Claude 3', 'Codex 2', 'Kiro 1', 'Thư viện 1']);
    const groups = [...root.querySelectorAll('.cn-group')];
    expect(groups.map((g) => g.querySelector('.cn-gh .st-lbl')!.textContent)).toEqual(['Skill của bạn', 'Từ plugin']);
    const cards = groups[0].querySelectorAll('.cn-skill');
    expect(cards[0].querySelector('b')!.textContent).toBe('/review');
    expect(cards[0].querySelector('.cn-tag')!.textContent).toBe('user');
    expect(cards[0].querySelector('.tag.ok')?.textContent).toContain('từ thư viện');
    expect(cards[1].textContent).toContain('Đưa vào thư viện');
    // The plugin name is the group's, not repeated on the card.
    expect(groups[1].querySelector('.cn-gh .mono')?.textContent).toBe('superpowers');
    expect(groups[1].querySelector('b')?.textContent).toBe('/plans');
  });

  it('filters skills by name or description', async () => {
    const { fixture, root } = await setup();
    root.querySelector<HTMLButtonElement>('#conn-skills-tab')!.click();
    fixture.detectChanges();
    const box = root.querySelector<HTMLInputElement>('.cn-filter input')!;
    box.value = 'plan';
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect([...root.querySelectorAll('.cn-skill b')].map((b) => b.textContent)).toEqual(['/plans']);
    box.value = 'zzz';
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(root.querySelector('.cn-empty')?.textContent).toContain('zzz');
  });

  it('offers library skills Kiro lacks and installs them into its folders', async () => {
    const { backend, fixture, root, click } = await setup();
    root.querySelector<HTMLButtonElement>('#conn-skills-tab')!.click();
    fixture.detectChanges();
    click('Kiro 1');
    const groups = [...root.querySelectorAll('.cn-group')];
    expect(groups.map((g) => g.querySelector('.cn-gh .st-lbl')!.textContent)).toEqual([
      'Dự án này',
      'Có trong thư viện, Kiro CLI chưa có',
    ]);
    expect(groups[0].querySelector('.cn-gh .mono')?.textContent).toBe('.kiro/skills');
    click('Cài cho tôi', groups[1] as HTMLElement);
    await fixture.whenStable();
    expect(backend.installSkill).toHaveBeenCalledWith('review', 'user', null, 'kiro');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root.querySelector<HTMLButtonElement>('.cn-skill .btn')?.disabled).toBe(false);
    });
    click('Đưa vào thư viện');
    await fixture.whenStable();
    expect(backend.importSkill).toHaveBeenCalledWith('kiro', 'extra', 'project', null);
  });

  it('imports a picked folder into the library', async () => {
    const { backend, fixture, root, click } = await setup();
    root.querySelector<HTMLButtonElement>('#conn-skills-tab')!.click();
    fixture.detectChanges();
    click('Nhập thư mục');
    await vi.waitFor(() => expect(backend.importSkillFolder).toHaveBeenCalledWith('/picked/deploy'));
  });

  it('lists tg-bridge then each server, and shows the selected one in the card', async () => {
    const { fixture, root } = await setup();
    expect(root.querySelector('#conn-mcp-tab')!.textContent!.trim()).toBe('MCP server · 2');
    const rows = [...root.querySelectorAll('.cn-row')];
    expect(rows.map((r) => r.querySelector('.cn-text b')!.textContent)).toEqual(['tg-bridge', 'github']);
    expect(rows[1].querySelector('.cn-sub')!.textContent).toBe('stdio · npx server');
    expect(rows[1].querySelector('.st-status')!.textContent!.trim()).toBe('Chưa kiểm tra');
    // The first server is selected until another row is picked.
    expect(rows[1].classList).toContain('on');
    expect(root.querySelector('.cn-card .cn-cmd')!.textContent).toBe('npx -y server');
    expect(root.querySelector('.cn-card')!.textContent).toContain('TOKEN · lưu trong Keychain');
    (rows[0].querySelector('.cn-pick') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(root.querySelector('.cn-card .cn-cmd')!.textContent).toBe('tg-studio --mcp-bridge');
  });

  it('tests a server and turns it off from its switch', async () => {
    const { backend, fixture, root, click } = await setup();
    click('Kiểm tra kết nối');
    await fixture.whenStable();
    expect(backend.testMcpServer).toHaveBeenCalledWith('one');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root.querySelectorAll<HTMLButtonElement>('.cn-row .st-switch')[1].disabled).toBe(false);
    });
    root.querySelectorAll<HTMLButtonElement>('.cn-row .st-switch')[1].click();
    await fixture.whenStable();
    expect(backend.saveMcpServer).toHaveBeenCalledWith(expect.objectContaining({ id: 'one', enabled: false }));
  });

  it('switches its labels to English at once', async () => {
    const { fixture, root, click } = await setup();
    setLang('en');
    try {
      fixture.detectChanges();
      expect(root.querySelector('#conn-mcp-tab')?.textContent?.trim()).toBe('MCP servers · 2');
      click('Remove');
      expect(root.querySelector('.conn-confirm')?.textContent).toContain('Delete this server?');
    } finally {
      setLang('vi');
    }
  });

  it('requires an inline confirmation before removing a server', async () => {
    const { backend, fixture, root, click } = await setup();
    click('Gỡ');
    expect(backend.deleteMcpServer).not.toHaveBeenCalled();
    click('Huỷ', root.querySelector<HTMLElement>('.conn-confirm')!);
    expect(backend.deleteMcpServer).not.toHaveBeenCalled();
    click('Gỡ');
    click('Gỡ', root.querySelector<HTMLElement>('.conn-confirm')!);
    await fixture.whenStable();
    expect(backend.deleteMcpServer).toHaveBeenCalledWith('one');
  });

  it('keeps environment values intact, discards cancelled edits and starts new servers from presets', async () => {
    const { backend, fixture, root, click } = await setup();
    click('Sửa');
    const value = root.querySelector<HTMLInputElement>('input[type=password]')!;
    expect(value.value).toBe('old=secret');
    value.value = 'new=secret with spaces';
    value.dispatchEvent(new Event('input'));
    click('Huỷ');
    expect(server.env[0].value).toBe('old=secret');
    expect(backend.saveMcpServer).not.toHaveBeenCalled();
    click('+ Thêm server');
    click('Filesystem');
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await fixture.whenStable();
    expect(backend.saveMcpServer).toHaveBeenCalledWith(
      expect.objectContaining({
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-filesystem', '/demo/my project'],
        projects: [],
      }),
    );
  });
});
