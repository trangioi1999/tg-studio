import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { setLang } from '../../i18n/translate';
import { UiService } from '../../services/app/ui.service';
import { VersionService } from '../../services/app/version.service';
import { RunsService } from '../../services/runs/runs.service';
import { BudgetService } from '../../services/usage/budget.service';
import { ChatBanners } from './banners';

describe('ChatBanners', () => {
  afterEach(() => { setLang('vi'); TestBed.resetTestingModule(); });

  function setup() {
    setLang('en');
    const backend = new MockBackend();
    const openUrl = vi.spyOn(backend, 'openUrl').mockResolvedValue();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
    const fixture = TestBed.createComponent(ChatBanners);
    return { fixture, openUrl, root: fixture.nativeElement as HTMLElement };
  }

  it('shows nothing when all is well', () => {
    const { fixture, root } = setup();
    TestBed.inject(VersionService).latest.set({ latest: '0.9.0', newer: false });
    fixture.detectChanges();
    expect(root.querySelector('.bn')).toBeNull();
  });

  it('a newer release opens its page; closing hides it for the session', () => {
    const { fixture, root, openUrl } = setup();
    TestBed.inject(VersionService).latest.set({ latest: '0.10.0', newer: true });
    fixture.detectChanges();
    const bn = root.querySelector('.bn[data-tone="accent"]')!;
    expect(bn.querySelector('b')?.textContent).toBe('TG Studio 0.10.0 is ready.');
    bn.querySelector<HTMLButtonElement>('.btn.primary')!.click();
    expect(openUrl).toHaveBeenCalledWith('https://github.com/trangioi1999/tg-studio/releases/tag/v0.10.0');
    bn.querySelector<HTMLButtonElement>('.bn-x')!.click();
    fixture.detectChanges();
    expect(root.querySelector('.bn')).toBeNull();
  });

  it('warns at 80 % of the daily budget and links to it', () => {
    const { fixture, root } = setup();
    const budget = TestBed.inject(BudgetService);
    budget.budgets.set({ perTask: null, daily: 10, monthly: null });
    vi.spyOn(budget, 'todayCost').mockReturnValue(8.2);
    vi.spyOn(budget, 'dailyLevel').mockReturnValue('warn');
    fixture.detectChanges();
    const bn = root.querySelector('.bn[data-tone="wait"]')!;
    expect(bn.textContent).toContain('82% of today’s budget used.');
    expect(bn.textContent).toContain('New runs pause at $10');
    bn.querySelector<HTMLButtonElement>('.bn-link')!.click();
    expect(TestBed.inject(UiService).settingsTab()).toBe('budget');
  });

  it('a plan limit hit names the window and when it resets, until it does', () => {
    const { fixture, root } = setup();
    const resetsAt = Date.now() + 3_600_000;
    TestBed.inject(RunsService).limits.set({
      claude: { agent: 'claude', at: Date.now(), windows: [{ id: 'five_hour', utilization: 1, resetsAt, status: 'rejected' }, { id: 'seven_day', utilization: 0.3, resetsAt: null, status: null }] },
      codex: { agent: 'codex', at: Date.now(), windows: [{ id: 'five_hour', utilization: 2, resetsAt: Date.now() - 1, status: null }] },
    });
    fixture.detectChanges();
    const all = root.querySelectorAll('.bn[data-tone="fail"]');
    expect(all.length).toBe(1);
    expect(all[0].querySelector('b')?.textContent).toBe('Claude hit the 5h limit.');
    expect(all[0].textContent).toContain('Resets at');
    expect(all[0].querySelector('.bn-link')?.textContent).toBe('Switch account');
  });
});
