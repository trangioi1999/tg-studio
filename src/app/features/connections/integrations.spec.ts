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
  it('shows one tab per agent with skills grouped by where they come from', async () => {
    const { fixture, root } = await setup();
    root.querySelector<HTMLButtonElement>('#conn-skills-tab')!.click();
    fixture.detectChanges();
    const tabs = [...root.querySelectorAll('.sk-tab')].map((b) => b.textContent!.replace(/\s+/g, ' ').trim());
    // Gemini has no skill folder, so no tab.
    expect(tabs).toEqual(['Claude Code 3', 'Codex 2', 'Kiro CLI 1', 'Thư viện của bạn 1']);
    const groups = [...root.querySelectorAll('.sk-group')];
    expect(groups.map((g) => g.querySelector('.sk-gh b')!.textContent)).toEqual(['Của bạn', 'Từ plugin']);
    const rows = groups[0].querySelectorAll('.sk-row');
    expect(rows[0].textContent).toContain('review');
    expect(rows[0].querySelector('.tag.ok')?.textContent).toContain('từ thư viện');
    expect(rows[1].textContent).toContain('Đưa vào thư viện');
    // The plugin name is the group's, not repeated on the row.
    expect(groups[1].querySelector('.sk-gh .mono')?.textContent).toBe('superpowers');
    expect(groups[1].querySelector('strong')?.textContent).toBe('plans');
  });

  it('offers library skills Kiro lacks and installs them into its folders', async () => {
    const { backend, fixture, root, click } = await setup();
    root.querySelector<HTMLButtonElement>('#conn-skills-tab')!.click();
    fixture.detectChanges();
    click('Kiro CLI 1');
    const groups = [...root.querySelectorAll('.sk-group')];
    expect(groups.map((g) => g.querySelector('.sk-gh b')!.textContent)).toEqual([
      'Trong dự án',
      'Có trong thư viện, Kiro CLI chưa có',
    ]);
    expect(groups[0].querySelector('.sk-gh .mono')?.textContent).toBe('.kiro/skills');
    click('Cài cho tôi', groups[1] as HTMLElement);
    await fixture.whenStable();
    expect(backend.installSkill).toHaveBeenCalledWith('review', 'user', null, 'kiro');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(root.querySelector<HTMLButtonElement>('.sk-row .btn')?.disabled).toBe(false);
    });
    click('Đưa vào thư viện');
    await fixture.whenStable();
    expect(backend.importSkill).toHaveBeenCalledWith('kiro', 'extra', 'project', null);
  });

  it('switches its labels to English at once', async () => {
    const { fixture, root, click } = await setup();
    setLang('en');
    try {
      fixture.detectChanges();
      expect(root.querySelector('.conn-section-head h2')?.textContent).toBe('Your servers');
      click('Delete');
      expect(root.querySelector('.conn-confirm')?.textContent).toContain('Delete this server?');
    } finally {
      setLang('vi');
    }
  });

  it('requires an inline confirmation before deleting a server', async () => {
    const { backend, fixture, root, click } = await setup();
    click('Xoá');
    expect(backend.deleteMcpServer).not.toHaveBeenCalled();
    click('Huỷ', root.querySelector<HTMLElement>('.conn-confirm')!);
    expect(backend.deleteMcpServer).not.toHaveBeenCalled();
    click('Xoá');
    click('Xoá', root.querySelector<HTMLElement>('.conn-confirm')!);
    await fixture.whenStable();
    expect(backend.deleteMcpServer).toHaveBeenCalledWith('one');
  });

  it('keeps environment values intact and discards cancelled edits', async () => {
    const { backend, fixture, root, click } = await setup();
    click('Sửa');
    const value = root.querySelector<HTMLInputElement>('input[type=password]')!;
    expect(value.value).toBe('old=secret');
    value.value = 'new=secret with spaces';
    value.dispatchEvent(new Event('input'));
    click('Huỷ');
    expect(server.env[0].value).toBe('old=secret');
    expect(backend.saveMcpServer).not.toHaveBeenCalled();
    click('Filesystem');
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await fixture.whenStable();
    expect(backend.saveMcpServer).toHaveBeenCalledWith(
      expect.objectContaining({
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-filesystem', '/demo/my project'],
      }),
    );
  });
});
