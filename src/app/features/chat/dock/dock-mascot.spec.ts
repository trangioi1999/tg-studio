import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ChatState } from '../chat.state';
import { toolHead } from '../conversation/tool-step';
import { Run } from '../../../services/runs/run';
import { CHEER_MS, DockMascot, mascotPose, NAP_MS } from './dock-mascot';

const run = (over: Partial<Run> = {}) => ({ status: 'running', permissions: [], lines: [], startedAt: 1000, endedAt: null, restored: false, ...over }) as Run;

describe('mascotPose', () => {
  it('does not run an explicitly completed command', () => {
    expect(mascotPose(run({ lines: [{ text: '› npm test ✓', tone: 'tool', head: { name: 'Bash', arg: 'npm test' } }] }), { now: 2000 }).pose).toBe('thinking');
  });

  it('shows failure for an idle session whose last turn failed', () => {
    expect(mascotPose(run({ status: 'idle', lastTurn: 'failed' }), { now: 5000, finishedAt: 4000 }).pose).toBe('error');
  });

  it('does not celebrate a stopped turn', () => {
    expect(mascotPose(run({ status: 'idle', lastTurn: 'stopped' }), { now: 5000, finishedAt: 4000 }).pose).toBe('idle');
  });

  it.each(['Bash', 'execute'])('runs for the active %s tool', (name) => {
    const head = name === 'execute' ? toolHead({ kind: 'execute' }) : { name, arg: 'npm test' };
    expect(mascotPose(run({ lines: [{ text: '› npm test', tone: 'tool', head }] }), { now: 2000, lastEvent: 1500 }).pose).toBe('running');
  });

  it.each(['Update', 'Write'])('types for the active %s tool', (name) => {
    expect(mascotPose(run({ lines: [{ text: '› src/app.ts', tone: 'tool', head: { name, arg: 'src/app.ts' } }] }), { now: 2000 }).pose).toBe('typing');
  });

  it('uses the last running step rather than an earlier command', () => {
    expect(mascotPose(run({ lines: [
      { text: '› npm test ✓', tone: 'tool', head: { name: 'Bash', arg: 'npm test' } },
      { text: '› src/app.ts', tone: 'tool', head: { name: 'Write', arg: 'src/app.ts' } },
    ] }), { now: 2000 }).pose).toBe('typing');
  });

  it('thinks while the last segment delegates to a child', () => {
    expect(mascotPose(run({ lines: [{ text: 'Giao cho Codex', tone: 'delegate', label: 'child' }] }), { now: 2000 }).pose).toBe('thinking');
  });

  it('does not reuse work from before the current turn', () => {
    expect(mascotPose(run({ turnAt: 3000, lines: [{ text: 'kết quả cũ', tone: 'text' }] }), { now: 3500, lastEvent: 2000 }).pose).toBe('thinking');
  });

  it('does not animate a failed tool as running', () => {
    expect(mascotPose(run({ lines: [{ text: '› npm test ✕', tone: 'tool', head: { name: 'Bash', arg: 'npm test' } }] }), { now: 2000 }).pose).toBe('thinking');
  });

  it('marks the dock cat as the lead for light motion', () => {
    TestBed.configureTestingModule({ providers: [{ provide: ChatState, useValue: {
      run: signal(run({ id: 'r' })), runs: { now: signal(2000), lastEvent: signal({ r: 1500 }) },
    } }] });
    const f = TestBed.createComponent(DockMascot);
    f.detectChanges();
    expect(f.nativeElement.querySelector('.mascot').hasAttribute('data-lead')).toBe(true);
  });

  it('thinks before the agent does anything, codes once it works or writes', () => {
    expect(mascotPose(run(), { now: 2000, lastEvent: 1500 }).pose).toBe('thinking');
    expect(mascotPose(run({ lines: [{ text: '› Đọc src/app.ts', tone: 'tool' }] }), { now: 2000, lastEvent: 1500 }).pose).toBe('typing');
    expect(mascotPose(run({ lines: [{ text: 'Đây là kết quả', tone: 'text' }] }), { now: 2000, lastEvent: 1500 }).pose).toBe('typing');
    // A new question: back to thinking.
    expect(mascotPose(run({ lines: [{ text: 'xong', tone: 'text' }, { text: 'thêm test', tone: 'user' }] }), { now: 2000 }).pose).toBe('thinking');
  });

  it('waits for approval and thinks when gone quiet', () => {
    const working = { lines: [{ text: '› Sửa a.ts', tone: 'tool' as const }] };
    expect(mascotPose(run({ ...working, permissions: [{}] as Run['permissions'] }), { now: 2000, lastEvent: 1500 }).pose).toBe('waiting');
    expect(mascotPose(run(working), { now: 40_000, lastEvent: 1500 }).pose).toBe('thinking');
  });

  it('cheers only for a turn it saw finish, then stands by, then sleeps', () => {
    const r = run({ status: 'idle' });
    expect(mascotPose(r, { now: 5000, lastEvent: 4000, finishedAt: 4000 })).toEqual({ pose: 'success', next: 4000 + CHEER_MS });
    expect(mascotPose(r, { now: 4000 + CHEER_MS, lastEvent: 4000, finishedAt: 4000 })).toEqual({ pose: 'idle', next: 4000 + NAP_MS });
    expect(mascotPose(r, { now: 4000 + NAP_MS, lastEvent: 4000, finishedAt: 4000 }).pose).toBe('sleep');
    // Opened already idle: no cheering.
    expect(mascotPose(r, { now: 5000, lastEvent: 4000 }).pose).toBe('idle');
  });

  it('is upset when the run failed, asleep for a closed session from history', () => {
    expect(mascotPose(run({ status: 'failed' }), { now: 5000 }).pose).toBe('error');
    expect(mascotPose(run({ status: 'stopped' }), { now: 5000 }).pose).toBe('idle');
    expect(mascotPose(run({ status: 'done', restored: true }), { now: 5000 }).pose).toBe('sleep');
  });
});
