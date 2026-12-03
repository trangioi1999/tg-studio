import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { Run } from '../../services/runs/run';
import { RunsService } from '../../services/runs/runs.service';
import { QuickOpenService } from '../../services/app/quick-open.service';
import { UiService } from '../../services/app/ui.service';
import { WorkspaceService } from '../../services/workspace.service';
import { QuickOpen } from './quick-open';

const run = (id: string, prompt: string, over: Partial<Run> = {}): Run => ({
  id, agent: 'claude', prompt, cwd: '/a', startedAt: 1, endedAt: 2,
  status: 'done', lines: [], usage: null, exitCode: 0, restored: true,
  task: true, permissions: [], lastMessage: '', group: null, thread: id, project: '',
  scope: null, waits: [], plan: [], progress: null, ...over,
});

describe('QuickOpen', () => {
  const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, metaKey: true, ctrlKey: true }));

  function render() {
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new MockBackend() }] });
    const fixture = TestBed.createComponent(QuickOpen);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, ui: TestBed.inject(UiService) };
  }

  it('does not open behind the agent window', () => {
    const { fixture, el, ui } = render();
    for (const key of ['p', 'k']) {
      ui.agentWindow.set('c');
      press(key);
      fixture.detectChanges();
      expect(el.querySelector('.qo')).toBeNull();
      ui.agentWindow.set(null);
      press(key);
      fixture.detectChanges();
      expect(el.querySelector('.qo')).not.toBeNull();
      TestBed.inject(QuickOpenService).close();
      fixture.detectChanges();
    }
  });

  it('⌘P chỉ tìm tệp, không liệt kê cuộc trò chuyện', () => {
    const { fixture, el } = render();
    TestBed.inject(RunsService).runs.set([run('t1', 'Làm lại thanh tiến độ')]);
    press('p');
    fixture.detectChanges();
    expect(TestBed.inject(QuickOpenService).mode()).toBe('files');
    expect(el.querySelector('.qo-thread')).toBeNull();
  });

  it('⌘K tìm cả cuộc trò chuyện: khớp tiêu đề đứng đầu, chọn thì mở run', () => {
    const { fixture, el, ui } = render();
    const openRun = vi.spyOn(ui, 'openRun');
    TestBed.inject(RunsService).runs.set([run('t1', 'Sửa test đăng nhập'), run('t2', 'Làm lại thanh tiến độ', { startedAt: 3 })]);
    press('k');
    fixture.detectChanges();
    expect(TestBed.inject(QuickOpenService).mode()).toBe('all');
    const input = el.querySelector<HTMLInputElement>('.qo-input')!;
    input.value = 'thanh tiến';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const first = el.querySelector<HTMLElement>('.qo-row')!;
    expect(first.classList).toContain('qo-thread');
    expect(first.textContent).toContain('Làm lại thanh tiến độ');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    fixture.detectChanges();
    expect(openRun).toHaveBeenCalledWith('t2');
    expect(el.querySelector('.qo')).toBeNull();
  });

  it('groups results, filters to chats or files, and bolds the typed part of a file name (boards Search, QuickOpen)', () => {
    const { fixture, el } = render();
    TestBed.inject(RunsService).runs.set([run('t1', 'Sửa auth')]);
    const ws = TestBed.inject(WorkspaceService);
    ws.projectFiles.set(['src/app/auth.service.ts', 'src-tauri/src/auth.rs']);
    press('k');
    fixture.detectChanges();
    const input = el.querySelector<HTMLInputElement>('.qo-input')!;
    input.value = 'auth';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect([...el.querySelectorAll('.qo-group')].map((g) => g.textContent)).toEqual(['Cuộc trò chuyện', 'Tệp']);
    expect(el.querySelector('.qo-row:not(.qo-thread) b')!.textContent).toBe('auth');
    expect([...el.querySelectorAll('.qo-ext')].map((b) => b.textContent)).toEqual(['TS', 'RS']);
    const seg = [...el.querySelectorAll<HTMLButtonElement>('.qo-seg button')];
    seg[1].click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.qo-row:not(.qo-thread)').length).toBe(0);
    seg[2].click();
    fixture.detectChanges();
    expect(el.querySelector('.qo-thread')).toBeNull();
    expect(el.querySelectorAll('.qo-row').length).toBe(2);
  });
});
