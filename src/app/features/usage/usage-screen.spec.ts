import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { setLang } from '../../i18n/translate';
import { AgentsService } from '../../services/agents/agents.service';
import { UiService } from '../../services/app/ui.service';
import { UsageScreen } from './usage-screen';

describe('Usage & cost screen', () => {
  let backend: MockBackend;
  beforeEach(() => {
    localStorage.clear();
    backend = new MockBackend();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
  });
  afterEach(() => { TestBed.resetTestingModule(); localStorage.clear(); setLang('vi'); });
  async function open() {
    await TestBed.inject(AgentsService).refresh();
    const fixture = TestBed.createComponent(UsageScreen);
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r));
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  it('is a page of its own: H1, plan limits and the cost ledger', async () => {
    const { root } = await open();
    expect(root.querySelector('h1#set-usage-h')?.textContent).toBe('Sử dụng và chi phí');
    expect(root.querySelector('.cost-limits')?.textContent).toContain('Hạn mức gói');
  });

  it('says a known source has no number yet, and reads again when asked', async () => {
    backend.accountLimits = async () => [];
    let claudeCalls = 0;
    backend.refreshClaudeLimits = async () => { claudeCalls += 1; return null; };
    const { root, fixture } = await open();
    expect(root.querySelector('.cost-limits')?.textContent).toContain('chưa có số');
    const before = claudeCalls;
    [...root.querySelectorAll<HTMLButtonElement>('.cost-limits button')].find((b) => b.textContent?.includes('Cập nhật'))!.click();
    await new Promise((r) => setTimeout(r)); fixture.detectChanges();
    expect(claudeCalls).toBe(before + 1);
  });

  it('prices and budget open Cài đặt › Ngân sách và giá', async () => {
    const { root } = await open();
    [...root.querySelectorAll<HTMLButtonElement>('.set-usage-head button')].find((b) => b.textContent?.includes('Giá'))!.click();
    const ui = TestBed.inject(UiService);
    expect(ui.screen()).toBe('settings');
    expect(ui.settingsTab()).toBe('budget');
  });

  it('titles follow the language', async () => {
    backend.accountLimits = async () => [];
    const { root, fixture } = await open();
    setLang('en'); fixture.detectChanges();
    expect(root.querySelector('#set-usage-h')?.textContent).toBe('Usage & cost');
    expect(root.querySelector('.cost-limits h2')?.textContent).toBe('Plan limits');
    expect(root.querySelector('.cost-limits')?.textContent).toContain('no number yet');
  });
});
