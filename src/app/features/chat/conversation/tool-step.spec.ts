import { UserMessage } from './user-message';
import { CUSTOM_ELEMENTS_SCHEMA, Component, input } from '@angular/core';
import { By } from '@angular/platform-browser';
import { JsonValue } from '../../../core/protocol';
import { TestBed } from '@angular/core/testing';
import { toolHead, toolKind, toolLabel, relativePath, miniDiff, resultLine, middleTruncate } from './tool-step';
import { segmentsOf } from './timeline';
import { ChatTurn, answerStat } from './chat-turn';
import { ChatState } from '../chat.state';
import { Delegations } from './delegations';
import { Run } from '../../../services/runs/run';
import { applyEvent } from '../../../services/runs/run-events';

@Component({ selector: 'tg-delegations', template: '' })
class StubDelegations {
  readonly parent = input<Run>();
  readonly only = input<readonly (string | number)[] | null>(null);
  readonly except = input<readonly (string | number)[]>([]);
  readonly subagents = input<boolean | null>(null);
}

const path = 'src/app/features/chat/conversation/very/deep/folder/SiteLayout.astro';
const change = (oldText = 'x\nPlugins\n', newText = 'x\nMarketplace\n') => ({ content: [{ type: 'diff', path, oldText, newText }] });
const base = (): Run => ({ id: 'r', agent: 'claude', prompt: '', cwd: '', startedAt: 0, endedAt: 1, status: 'done', lines: [], usage: null, exitCode: 0, restored: false, task: true, permissions: [], lastMessage: '', group: null, thread: 'r', project: '', scope: null, waits: [], plan: [], progress: null });

describe('Dòng công cụ CLI', () => {
  it('lấy mô tả của lệnh làm tên bước, và chọn biểu tượng theo công cụ', () => {
    const update = { toolCallId: 'b', kind: 'execute', title: 'T=$(mktemp -d); printf x', rawInput: { command: 'T=$(mktemp -d); printf x', description: ' Test the CLIs ' } };
    expect(toolHead(update)).toEqual({ name: 'Bash', arg: 'T=$(mktemp -d); printf x', desc: 'Test the CLIs' });
    const lines = applyEvent(base(), { runId: 'r', agent: 'claude', kind: 'tool', line: null, usage: null, code: null, atMs: 1, data: update as JsonValue }, { stopping: false }).run.lines;
    const seg = segmentsOf(lines, false)[0];
    expect(seg.kind === 'work' && seg.steps[0].text).toBe('Test the CLIs');
    expect([toolKind('Bash'), toolKind('Read'), toolKind('MultiEdit'), toolKind('Grep'), toolKind('WebFetch'), toolKind('Task'), toolKind('mcp__x__y')])
      .toEqual(['run', 'read', 'edit', 'search', 'web', 'agent', 'other']);
  });

  it('dòng dưới câu trả lời: thời gian, token mới, token ra, tổng, % hạn mức, không có $', () => {
    const r = base();
    const usage = { inputTokens: 165000, cachedInputTokens: 8100000, outputTokens: 41200, costUsd: 0.42, source: 'reported' as const, cumulative: true };
    const quota = (last: number | null) => ({ start: 0.41, reset: 1000, carried: 0, last });
    const stat = answerStat(r, { ms: 52000, usage, quota: quota(0.44) });
    expect(stat).toMatchObject({ time: '52s', tokens: '↑ 165k · ↓ 41.2k · 8.3M token', quota: '3.00%' });
    expect(stat).not.toHaveProperty('cost');
    expect(answerStat(r, { usage, quota: quota(0.4125) })?.quota).toBe('0.25%');
    expect(answerStat(r, { usage, quota: quota(0.41) })?.quota).toBe('<0.01%');
    expect(answerStat(r, { usage, quota: quota(null) })?.quota).toBeNull();
    expect(answerStat(r, { usage })?.quota).toBeNull();
    expect(answerStat(r, { ms: 3000, live: { inputTokens: null, outputTokens: 40, estimated: true } })?.tokens).toBe('↓ ~40 token');
    expect(answerStat(r, { ms: 3000, live: { inputTokens: 1200, cachedInputTokens: 2000, outputTokens: 40, estimated: false } })?.tokens).toBe('↑ 1.2k · ↓ 40 · 3.2k token');
    expect(answerStat(r, undefined)).toBeNull();
  });

  it('lấy tên và đối số theo thứ tự ưu tiên', () => {
    expect(toolHead({ kind: 'execute', rawInput: { command: 'npm test' } })).toEqual({ name: 'Bash', arg: 'npm test' });
    expect(toolHead({ _meta: { claudeCode: { toolName: 'Grep' } }, rawInput: { pattern: 'Plugins' } })).toEqual({ name: 'Grep', arg: 'Plugins' });
    expect(toolHead({ kind: 'execute', rawInput: { command: ['npm', 'test'], path: 'a' } }).arg).toBe('npm test');
    expect(toolHead({ kind: 'execute', title: 'npm test', rawInput: {} }).arg).toBe('npm test');
    expect(toolHead({ kind: 'execute', title: 'Terminal', rawInput: {} }).arg).toBeNull();
    expect(relativePath('/Users/you/demo/src/app/app.ts', ['/Users/you/demo'])).toBe('src/app/app.ts');
    expect(relativePath('/Users/you/demo/.tg/wt-d2ce28ba/src/app/app.ts', ['/other'])).toBe('src/app/app.ts');
    expect(relativePath('/Users/you/demo/.tg/worktrees/d2ce28ba/src/app/app.ts', ['/other'])).toBe('src/app/app.ts');
    expect(toolLabel('Bash')).toBe('Chạy lệnh');
    expect(toolLabel('Update')).toBe('Sửa');
    expect(toolLabel('mcp__x__y')).toBe('mcp__x__y');
    expect(toolHead({ kind: 'read', locations: [{ path }] })).toEqual({ name: 'Read', arg: path });
    expect(toolHead({ title: 'Công cụ khác' })).toEqual({ name: 'Công cụ khác', arg: null });
  });
  it('chỉ lấy dòng thay đổi, giữ các dòng chung ở giữa', () => {
    expect(miniDiff(change())).toEqual({ path, added: 1, removed: 1, lines: [{ sign: '-', text: 'Plugins' }, { sign: '+', text: 'Marketplace' }], more: 0 });
    expect(miniDiff(change('a\ngiữ\nb\n', 'c\ngiữ\nd\n'))).toMatchObject({ added: 2, removed: 2 });
    expect(miniDiff({})).toBeNull();
  });
  it('bỏ LCS khi phần giữa vượt ngưỡng, giới hạn dòng và đếm phần còn lại', () => {
    const oldLines = Array.from({ length: 3000 }, (_, i) => `cũ ${i}`);
    const newLines = Array.from({ length: 3000 }, (_, i) => `mới ${i}`);
    oldLines[1500] = newLines[1500] = 'dòng chung giữa';
    const diff = miniDiff(change(['đầu', ...oldLines, 'cuối'].join('\n'), ['đầu', ...newLines, 'cuối'].join('\n')))!;
    expect(diff).toMatchObject({ added: 3000, removed: 3000, more: 5994 });
    expect(diff.lines).toEqual(oldLines.slice(0, 6).map(text => ({ sign: '-', text })));
  });
  it('tái sử dụng diff trùng nội dung, tính lại khi đường dẫn hoặc nội dung đổi', () => {
    const event = (run: Run, data: Record<string, unknown>) => applyEvent(run, { runId: 'r', agent: 'claude', kind: 'tool', atMs: 0, line: null, usage: null, code: null, data: { toolCallId: 't', ...data } as JsonValue }, { stopping: false }).run;
    let run = event(base(), change());
    const original = run.lines[0].diff;
    run = event(run, { status: 'in_progress', ...change() });
    expect(run.lines[0].diff).toBe(original);
    run = event(run, { status: 'completed' });
    expect(run.lines[0].diff).toBe(original);
    for (const data of [change('khác', 'mới'), change('khác nữa', 'mới'), { content: [{ ...change('khác nữa', 'mới').content[0], path: 'khác.ts' }] }]) {
      const previous = run.lines[0].diff;
      run = event(run, data);
      expect(run.lines[0].diff).not.toBe(previous);
      expect(run.lines[0].diff).toEqual(miniDiff(data));
    }
  });
  it('hiện chờ duyệt cho work live, không spinner khi chạy và ẩn dòng live khi xong', () => {
    TestBed.configureTestingModule({ providers: [{ provide: ChatState, useValue: { runs: { now: () => 1 } } }] });
    TestBed.overrideComponent(ChatTurn, { remove: { imports: [Delegations, UserMessage] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
    const fixture = TestBed.createComponent(ChatTurn);
    const run: Run = { ...base(), status: 'running', lines: [{ text: '› Đọc tệp', tone: 'tool' }], permissions: [{ requestId: 'p', toolCall: {}, options: [], rule: null }] };
    fixture.componentRef.setInput('run', run);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.cl-work')?.textContent).toContain('Chờ bạn duyệt · Đọc tệp');
    expect(el.querySelector('.cl-live .wait-dot')).not.toBeNull();
    fixture.componentRef.setInput('run', { ...run, permissions: [] });
    fixture.detectChanges();
    expect(el.querySelector('.cl-live')?.textContent).toContain('Đọc tệp');
    expect(el.querySelector('.cl-live .spin')).toBeNull();
    expect(el.querySelector('.cl-work')?.textContent).not.toContain('Chờ bạn duyệt');
    fixture.componentRef.setInput('run', { ...run, status: 'done' });
    fixture.detectChanges();
    expect(el.querySelector('.cl-live')).toBeNull();
  });
  it('tiến độ hiện một lần: thanh tiến độ thay dòng tg-bridge, ẩn khi lượt xong', () => {
    TestBed.configureTestingModule({ providers: [{ provide: ChatState, useValue: { runs: { now: () => 1 } } }] });
    TestBed.overrideComponent(ChatTurn, { remove: { imports: [Delegations, UserMessage] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
    const fixture = TestBed.createComponent(ChatTurn);
    const run: Run = { ...base(), status: 'running', progress: { step: 'Viết test', pct: 40, note: null, at: 1 },
      lines: [{ text: '› Đọc tệp ✓', tone: 'tool' }, { text: '◆ tg-bridge · Viết test (40%)', tone: 'tool', key: 'progress' }] };
    fixture.componentRef.setInput('run', run);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.turn-progress')?.textContent).toContain('Viết test');
    expect(el.querySelector('.cl-work')?.textContent).toContain('Đọc tệp');
    expect(el.querySelector('.cl-work')?.textContent).not.toContain('tg-bridge');
    fixture.componentRef.setInput('run', { ...run, status: 'idle' });
    fixture.detectChanges();
    expect(el.querySelector('.turn-progress')).toBeNull();
    expect(el.querySelector('.cl-work')).toBeNull();
    expect(el.querySelector('.cl-done')?.textContent).toContain('Đọc tệp');
    expect(el.querySelector('.cl-done')?.textContent).not.toContain('tg-bridge');
  });
  it('subagent nằm chung khối giao việc cuối của lượt, không thì ở cuối', () => {
    TestBed.configureTestingModule({ providers: [{ provide: ChatState, useValue: { runs: { now: () => 1 } } }] });
    TestBed.overrideComponent(ChatTurn, { remove: { imports: [Delegations, UserMessage] }, add: { imports: [StubDelegations], schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
    const fixture = TestBed.createComponent(ChatTurn);
    const blocks = () => fixture.debugElement.queryAll(By.directive(StubDelegations)).map((d) => (d.componentInstance as StubDelegations).subagents());
    fixture.componentRef.setInput('run', { ...base(), lines: [
      { text: '◆ tg-bridge · giao cho Codex: A', tone: 'delegate', label: 'd1' }, { text: 'Đã giao.', tone: 'text' },
      { text: '◆ tg-bridge · giao cho Codex: B', tone: 'delegate', label: 'd2' },
    ] });
    fixture.detectChanges();
    expect(blocks()).toEqual([null, true, false]);
    fixture.componentRef.setInput('run', { ...base(), lines: [{ text: 'Xong.', tone: 'text' }] });
    fixture.detectChanges();
    expect(blocks()).toEqual([null]);
  });
  it('trạng thái đang chạy của lượt là "Đang chạy"', () => {
    TestBed.configureTestingModule({ providers: [{ provide: ChatState, useValue: { runs: { now: () => 1 } } }] });
    TestBed.overrideComponent(ChatTurn, { remove: { imports: [Delegations, UserMessage] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
    const fixture = TestBed.createComponent(ChatTurn);
    fixture.componentRef.setInput('run', { ...base(), status: 'running' });
    fixture.detectChanges();
    const pill = (fixture.nativeElement as HTMLElement).querySelector('.turn-who .pill')!;
    expect(pill.textContent?.trim()).toBe('Đang chạy');
    expect(pill.querySelector('.spin')).not.toBeNull();
  });
  it('lấy dòng kết quả cuối khác rỗng và giới hạn 120 ký tự', () => {
    expect(resultLine({ content: [{ type: 'content', content: { type: 'text', text: '212 dòng\n' } }] })).toBe('212 dòng');
    expect(resultLine({ content: [{ type: 'text', text: 'a\n' + 'b'.repeat(200) + '\n' }] })?.length).toBeLessThanOrEqual(120);
    expect(resultLine(change())).toBeNull();
  });
  it('Read hiện số dòng, không hiện dòng cuối của tệp', () => {
    const text = { content: [{ type: 'content', content: { type: 'text', text: 'a\nb\nc\n' } }] };
    expect(resultLine(text, 'Read')).toBe('3 dòng');
    expect(resultLine(text, 'Bash')).toBe('c');
    expect(resultLine({ content: [] }, 'Read')).toBeNull();
    const run = applyEvent(base(), { runId: 'r', agent: 'claude', kind: 'tool', atMs: 0, line: null, usage: null, code: null, data: { toolCallId: 't', kind: 'read', status: 'completed', locations: [{ path }], content: [{ type: 'content', content: { type: 'text', text: 'x\ny\n' } }] } as JsonValue }, { stopping: false }).run;
    expect(run.lines[0].result).toBe('2 dòng');
  });
  it('permLabel dùng tên trên menu quyền, trong tooltip của dòng meta', () => {
    TestBed.configureTestingModule({ providers: [{ provide: ChatState, useValue: { runs: { now: () => 1 } } }] });
    TestBed.overrideComponent(ChatTurn, { remove: { imports: [Delegations, UserMessage] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
    const fixture = TestBed.createComponent(ChatTurn);
    const label = (perm: 'ask' | 'auto', place: 'direct' | 'draft') => {
      fixture.componentRef.setInput('run', { ...base(), perm, place });
      fixture.detectChanges();
      return fixture.nativeElement.querySelector('.turn-who .turn-meta')?.getAttribute('title');
    };
    expect(label('auto', 'direct')).toContain('Tự làm · thư mục hiện tại');
    expect(label('ask', 'draft')).toContain('Hỏi trước · bản nháp');
  });
  it('chỉ tách tên tệp đậm cho đối số dạng đường dẫn, dấu đóng ngoài phần bị cắt', () => {
    TestBed.configureTestingModule({ providers: [{ provide: ChatState, useValue: { runs: { now: () => 1 } } }] });
    TestBed.overrideComponent(ChatTurn, { remove: { imports: [Delegations, UserMessage] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
    const fixture = TestBed.createComponent(ChatTurn);
    const step = (name: string, arg: string) => ({ text: '› x', tone: 'tool' as const, head: { name, arg } });
    const render = (name: string, arg: string) => {
      fixture.componentRef.setInput('run', { ...base(), lines: [step(name, arg)] });
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    };
    let el = render('Read', path);
    expect(el.querySelector('.cl-arg-file')?.textContent).toBe('SiteLayout.astro');
    el = render('Bash', 'cat src/a/b.ts');
    expect(el.querySelector('.cl-arg-prefix')?.textContent).toBe('cat src/a/b.ts');
    expect(el.querySelector('.cl-arg-file')?.textContent).toBe('');
    el = render('Fetch', 'https://example.com/a/b');
    expect(el.querySelector('.cl-arg-file')?.textContent).toBe('');
    el = render('Grep', 'foo bar/baz');
    expect(el.querySelector('.cl-arg-file')?.textContent).toBe('');
  });
  it('long_path_is_middle_truncated', () => {
    const text = middleTruncate(path, 40);
    expect(text.length).toBeLessThanOrEqual(40);
    expect(text.endsWith('SiteLayout.astro')).toBe(true);
    expect(text).toContain('…');
    expect(middleTruncate('a.ts', 40)).toBe('a.ts');
  });
  it('mini_diff_is_capped', () => {
    expect(miniDiff(change('', Array.from({ length: 400 }, (_, i) => `dòng ${i}`).join('\n') + '\n'))).toMatchObject({ added: 400, removed: 0, more: 394 });
    expect(miniDiff(change('', 'a\n'.repeat(400)))?.lines).toHaveLength(6);
  });
  it('giữ dữ liệu qua cập nhật trạng thái, giữ text/label cũ và chuyển lỗi sang bước lỗi', () => {
    const event = (run: Run, data: Record<string, unknown>) => applyEvent(run, { runId: 'r', agent: 'claude', kind: 'tool', atMs: 0, line: null, usage: null, code: null, data: data as JsonValue }, { stopping: false }).run;
    let run = event(base(), { toolCallId: 't', title: 'Sửa tệp', kind: 'edit', rawInput: { file_path: path }, ...change() });
    run = event(run, { toolCallId: 't', status: 'failed' });
    expect(run.lines[0]).toMatchObject({ text: '› Sửa tệp ✕', label: 'Sửa tệp', head: { name: 'Update', arg: path }, diff: { added: 1 } });
    expect(segmentsOf(run.lines, false)[0]).toMatchObject({ kind: 'work', failed: 1, steps: [{ state: 'failed', head: { name: 'Update', arg: path }, diff: { added: 1 } }] });
  });
  it('giữ cấu trúc dòng cũ khi event chỉ có tiêu đề', () => {
    const run = applyEvent(base(), { runId: 'r', agent: 'claude', kind: 'tool', atMs: 0, line: null, usage: null, code: null, data: { toolCallId: 't', title: 'Chạy test', status: 'completed' } }, { stopping: false }).run;
    expect(run.lines).toEqual([{ key: 'tool:t', label: 'Chạy test', text: '› Chạy test ✓', tone: 'tool', at: 0, end: 0 }]);
  });
  it('hiện ba bước cuối, gộp hai bước trước và giữ title đầy đủ', async () => {
    TestBed.configureTestingModule({ providers: [{ provide: ChatState, useValue: { runs: { now: () => 1 } } }] });
    TestBed.overrideComponent(ChatTurn, { remove: { imports: [Delegations, UserMessage] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
    const fixture = TestBed.createComponent(ChatTurn);
    const run: Run = { ...base(), status: 'running' };
    run.lines = Array.from({ length: 5 }, () => ({ text: '› Sửa tệp ✓', tone: 'tool' as const, head: { name: 'Update', arg: path }, diff: miniDiff(change('', 'a\n'.repeat(400)))! }));
    expect(segmentsOf(run.lines, false)[0]).toMatchObject({ steps: run.lines.map(l => ({ head: l.head, diff: l.diff })) });
    fixture.componentRef.setInput('run', run);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect([...el.querySelectorAll('.cl-step')].filter(e => !e.closest('details'))).toHaveLength(3);
    const earlier = el.querySelector('details')!;
    expect(earlier.open).toBe(false);
    expect(earlier.querySelector('summary')?.textContent).toContain('2 bước trước');
    expect(earlier.querySelectorAll('.cl-step')).toHaveLength(2);
    expect(el.querySelector('.cl-arg')?.getAttribute('title')).toBe(path);
    expect(el.querySelector('.cl-arg')?.textContent).toContain('…');
    expect(el.querySelector('.cl-step')?.textContent).toContain('… và 394 dòng nữa');
    expect(el.querySelector('.cl-step')?.textContent).toContain('+400');
    expect(el.querySelectorAll('.cl-step')[0].querySelectorAll('.cl-diff-line')).toHaveLength(6);
  });
  it('lượt xong gộp nhật ký thành một dòng: số bước, số tệp, mở ra xem đủ', () => {
    TestBed.configureTestingModule({ providers: [{ provide: ChatState, useValue: { runs: { now: () => 1 } } }] });
    TestBed.overrideComponent(ChatTurn, { remove: { imports: [Delegations, UserMessage] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });
    const fixture = TestBed.createComponent(ChatTurn);
    const run = base();
    run.lines = Array.from({ length: 5 }, () => ({ text: '› Sửa tệp ✓', tone: 'tool' as const, head: { name: 'Update', arg: path }, diff: miniDiff(change('', 'a\n'))! }));
    fixture.componentRef.setInput('run', run);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const done = el.querySelector<HTMLDetailsElement>('details.cl-done')!;
    expect(done.open).toBe(false);
    expect(done.querySelector('summary')?.textContent).toContain('5 bước');
    expect(done.querySelectorAll('.cl-step')).toHaveLength(5);
  });
});
