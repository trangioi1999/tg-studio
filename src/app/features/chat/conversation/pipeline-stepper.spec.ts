import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Run } from '../../../services/runs/run';
import { ChatState } from '../chat.state';
import { PipelineStepper } from './pipeline-stepper';

const run = (over: Partial<Run>): Run => ({
  id: 'r', agent: 'claude', prompt: 'p', cwd: '/a', startedAt: 0, endedAt: null, status: 'running', lines: [], usage: null, exitCode: null, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, thread: 't', project: '/a', scope: null, waits: [], plan: [], progress: null, ...over,
});

describe('PipelineStepper (board Pipeline)', () => {
  it('shows a card per step with its number, state, description and meta', () => {
    const runs = signal<Run[]>([run({ id: 'a', status: 'done', endedAt: 130_000 }), run({ id: 'b', agent: 'codex', startedAt: 130_000 })]);
    const pipeline = {
      id: 'p', task: 't', repo: '/a', current: 1, status: 'running', error: null, runIds: ['a', 'b', null],
      steps: [{ name: 'Plan', agent: 'claude', template: '' }, { name: 'Build', agent: 'codex', template: '' }, { name: 'Docs', agent: 'gemini', template: '' }],
    };
    TestBed.configureTestingModule({ providers: [{ provide: ChatState, useValue: {
      pipelineOf: () => ({ pipeline, step: 1 }), runs: { runs, now: () => 200_000, selectedId: signal(null) },
    } }] });
    const fixture = TestBed.createComponent(PipelineStepper);
    fixture.detectChanges();
    const cards = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.stepper li'));
    expect(cards.map((c) => c.getAttribute('data-state'))).toEqual(['done', 'running', 'pending']);
    expect(cards[0].querySelector('.pl-n')?.textContent).toBe('BƯỚC 1');
    expect(cards[0].querySelector('.pill')?.textContent).toBe('Xong');
    expect(cards[0].querySelector('.pl-desc')?.textContent).toBe('Đọc code và lập kế hoạch từng bước.');
    expect(cards[0].querySelector('.pl-meta')?.textContent).toBe('2m 10s');
    expect(cards[1].querySelector('.pl-meta')?.textContent).toContain('đang chạy');
    expect(cards[2].querySelector('.pl-desc')).toBeNull();
    expect(cards[2].querySelector('.pl-meta')?.textContent).toBe('bắt đầu sau bước 2');
    expect(cards[2].querySelector('.pl-arrow')).toBeNull();
    expect(cards[1].classList.contains('current')).toBe(true);
  });
});
