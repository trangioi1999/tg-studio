import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../core/backend';
import { MockBackend } from '../core/mock/mock-backend';
import { ProjectSettings } from '../core/protocol';
import { AgentsService } from '../services/agents/agents.service';
import { ChatDefaultsService } from '../services/app/chat-defaults.service';
import { ProjectStatusService } from '../services/runs/project-status.service';
import { setLang } from '../i18n/translate';
import { ProjectSettingsForm, lastRunText } from './project-settings';

class Backend extends MockBackend {
  saved: [string, ProjectSettings][] = [];
  override async projectSettings() { return { setup: 'npm ci', check: 'npm test', autoFix: true, maxFixRounds: 2, checkOn: true }; }
  override async setProjectSettings(root: string, s: ProjectSettings) { this.saved.push([root, s]); }
  override async listBranches() { return ['main', 'dev']; }
}

async function setup() {
  localStorage.clear();
  const backend = new Backend();
  TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
  await TestBed.inject(AgentsService).refresh();
  const fixture = TestBed.createComponent(ProjectSettingsForm);
  fixture.componentRef.setInput('root', '/repo');
  const settle = async () => { for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r)); fixture.detectChanges(); } };
  fixture.detectChanges();
  await settle();
  return { backend, fixture, el: fixture.nativeElement as HTMLElement, settle };
}

describe('ProjectSettingsForm (board ProjectSettings)', () => {
  afterEach(() => { setLang('vi'); localStorage.clear(); });

  it('shows the saved scripts of the project', async () => {
    const { el } = await setup();
    expect(el.querySelector<HTMLTextAreaElement>('#hk-setup')!.value).toBe('npm ci');
    expect(el.querySelector<HTMLTextAreaElement>('#hk-check')!.value).toBe('npm test');
    expect(el.querySelector('.st-switch')?.getAttribute('aria-checked')).toBe('true');
  });

  it('saves as you go: the switch at once, typing when you leave the field', async () => {
    const { backend, el, settle } = await setup();
    el.querySelector<HTMLButtonElement>('.st-switch')!.click();
    await settle();
    expect(backend.saved.at(-1)).toEqual(['/repo', { setup: 'npm ci', check: 'npm test', autoFix: true, maxFixRounds: 2, checkOn: false }]);
    const check = el.querySelector<HTMLTextAreaElement>('#hk-check')!;
    check.value = 'npm run lint && npm test';
    check.dispatchEvent(new Event('input'));
    const rounds = el.querySelector<HTMLSelectElement>('.hk-rounds')!;
    rounds.value = '5';
    rounds.dispatchEvent(new Event('change'));
    await settle();
    expect(backend.saved.at(-1)).toEqual(['/repo', { setup: 'npm ci', check: 'npm run lint && npm test', autoFix: true, maxFixRounds: 5, checkOn: false }]);
    expect(el.textContent).toContain('Đã lưu');
  });

  it('keeps the defaults of a new chat for this project', async () => {
    const { el, settle } = await setup();
    const [agent, place, base] = [...el.querySelectorAll<HTMLSelectElement>('.hk-row select')];
    agent.value = 'codex'; agent.dispatchEvent(new Event('change'));
    place.value = 'draft'; place.dispatchEvent(new Event('change'));
    base.value = 'dev'; base.dispatchEvent(new Event('change'));
    await settle();
    expect(TestBed.inject(ChatDefaultsService).forProject('/repo')).toEqual({ agent: 'codex', place: 'draft', base: 'dev' });
  });

  it('says how the scripts last went', async () => {
    setLang('en');
    const { el, settle } = await setup();
    TestBed.inject(ProjectStatusService).record('/repo', 'check', { ok: false, at: Date.now(), secs: 4, summary: '1 test failed', fixedBy: 'claude' });
    await settle();
    expect(el.querySelector('.hk-last')?.textContent).toBe('✗ Last check failed · 1 test failed · fix sent to Claude');
    expect(lastRunText('setup', { ok: true, at: new Date(2026, 11, 2, 16, 12).getTime(), secs: 38 })).toMatch(/^✓ Last run 38s · Dec 2, /);
    expect(lastRunText('setup', undefined)).toBeNull();
  });
});
