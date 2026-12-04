import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { AgentEvent } from '../../core/protocol';
import { Run } from './run';
import { RunsService } from './runs.service';
import { ProjectStatusService } from './project-status.service';

const note = (code: string, params: Record<string, unknown> = {}): AgentEvent => ({
  runId: 'r', agent: 'claude', kind: 'stderr', line: '', usage: null, code: null, atMs: 5, data: { code, params } as never,
});

describe('ProjectStatusService', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it("remembers how a project's setup script last went, from the core's notes", () => {
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new MockBackend() }] });
    TestBed.inject(RunsService).runs.set([{ id: 'r', project: '/repo' } as Run]);
    const s = TestBed.inject(ProjectStatusService);
    const on = (e: AgentEvent) => (s as unknown as { on(e: AgentEvent): void }).on(e);
    on(note('task.noteSetupRunning'));
    expect(s.status()['/repo']).toBeUndefined();
    on(note('task.noteSetupDone', { seconds: 38 }));
    expect(s.status()['/repo'].setup).toEqual({ ok: true, at: 5, secs: 38 });
    on(note('task.setupFailed', { code: 1 }));
    expect(s.status()['/repo'].setup).toEqual({ ok: false, at: 5, secs: null });
    expect(JSON.parse(localStorage.getItem('tg.projectStatus')!)['/repo'].setup.ok).toBe(false);
  });
});
