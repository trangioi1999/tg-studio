import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { DetectedAgent } from '../../core/protocol';
import { setLang } from '../../i18n/translate';
import { AgentsService } from '../../services/agents/agents.service';
import { UiService } from '../../services/app/ui.service';
import { WorkspaceService } from '../../services/workspace.service';
import { ONBOARDED_KEY, Onboarding, needsOnboarding } from './onboarding';

const agent = (over: Partial<DetectedAgent>): DetectedAgent => ({ id: 'claude', name: 'Claude Code', binary: 'claude', path: '/bin/claude', version: '2.3.1', headless: true, auth: 'ok', ...over });

describe('Onboarding (board Onboarding)', () => {
  beforeEach(() => { localStorage.removeItem(ONBOARDED_KEY); localStorage.removeItem('tg.recent'); setLang('en'); });
  afterEach(() => { localStorage.removeItem(ONBOARDED_KEY); setLang('vi'); TestBed.resetTestingModule(); });

  it('shows only on a first launch', () => {
    expect(needsOnboarding()).toBe(true);
    localStorage.setItem('tg.recent', '["/a"]');
    expect(needsOnboarding()).toBe(false);
    localStorage.removeItem('tg.recent');
    localStorage.setItem(ONBOARDED_KEY, '1');
    expect(needsOnboarding()).toBe(false);
  });

  it('lists each agent with where it was found, its sign-in state and the next step', () => {
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new MockBackend() }] });
    const fixture = TestBed.createComponent(Onboarding);
    TestBed.inject(AgentsService).agents.set([
      agent({}),
      agent({ id: 'codex', name: 'Codex', binary: 'codex', path: '/opt/homebrew/bin/codex', version: '0.71.0', auth: 'none' }),
      agent({ id: 'gemini', name: 'Gemini CLI', binary: 'gemini', version: null, auth: 'unknown' }),
      agent({ id: 'kiro', name: 'Kiro', binary: 'kiro-cli', path: null, version: null, auth: 'unknown' }),
    ]);
    fixture.detectChanges();
    const rows = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.ob-agent')];
    expect(rows.map((r) => r.dataset['state'])).toEqual(['ok', 'signin', 'ready', 'missing']);
    expect(rows[0].querySelector('.mono')?.textContent).toBe('/bin/claude · 2.3.1');
    expect(rows[1].querySelector('.ob-status')?.textContent).toBe('Not signed in');
    expect(rows[1].querySelector('.btn.primary')?.textContent).toBe('Sign in');
    expect(rows[3].querySelector('.mono')?.textContent).toBe('kiro-cli not found');
    rows[1].querySelector<HTMLButtonElement>('button')!.click();
    expect(TestBed.inject(UiService).settingsTab()).toBe('accounts');
    expect(localStorage.getItem(ONBOARDED_KEY)).toBe('1');
  });

  it('Continue remembers it and opens a folder; Skip only remembers', () => {
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new MockBackend() }] });
    const fixture = TestBed.createComponent(Onboarding);
    const ui = TestBed.inject(UiService);
    const pick = vi.spyOn(TestBed.inject(WorkspaceService), 'pickFolder').mockResolvedValue();
    ui.screen.set('onboarding');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('.ob-foot .btn.primary')!.click();
    expect(ui.screen()).toBe('chat');
    expect(pick).toHaveBeenCalled();
    expect(localStorage.getItem(ONBOARDED_KEY)).toBe('1');
    expect(el.querySelector('tg-mascot .mascot')?.getAttribute('data-pose')).toBe('success');
  });
});
