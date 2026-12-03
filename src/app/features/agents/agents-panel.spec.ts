import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { AgentsService } from '../../services/agents/agents.service';
import { ChatDefaultsService } from '../../services/app/chat-defaults.service';
import { ThemeService } from '../../services/app/theme.service';
import { UiService } from '../../services/app/ui.service';
import { AgentsPanel } from './agents-panel';

describe('Cài đặt › Agent (board Settings)', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new MockBackend() }] });
  });
  afterEach(() => localStorage.clear());

  async function setup() {
    await TestBed.inject(AgentsService).refresh();
    const fixture = TestBed.createComponent(AgentsPanel);
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r));
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }
  const button = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;

  it('lists agents with version · path · mode and a status pill', async () => {
    const { el } = await setup();
    const rows = [...el.querySelectorAll('.ag-agent')];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].querySelector('.st-where')?.textContent).toContain('· native');
    expect(rows[0].querySelector('.st-status')?.textContent?.trim()).toBe('Sẵn sàng');
  });

  it('sets the defaults of a new chat', async () => {
    const { el, fixture } = await setup();
    const d = TestBed.inject(ChatDefaultsService);
    button(el, 'Chỉ hỏi').click();
    button(el, 'Bản nháp').click();
    el.querySelector<HTMLButtonElement>('.st-switch')!.click();
    fixture.detectChanges();
    expect(d.value()).toEqual({ perm: 'read', place: 'draft', warm: false });
    expect(button(el, 'Chỉ hỏi').getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('.st-switch')?.getAttribute('aria-checked')).toBe('false');
  });

  it('marks the account in use, and links to accounts and network', async () => {
    const { el } = await setup();
    expect(el.querySelectorAll('.ag-tag').length).toBeGreaterThan(0);
    button(el, 'Quản lý tài khoản →').click();
    expect(TestBed.inject(UiService).settingsTab()).toBe('accounts');
    el.querySelector<HTMLButtonElement>('.ag-link')!.click();
    expect(TestBed.inject(UiService).settingsTab()).toBe('network');
  });

  it('theme tiles switch the theme', async () => {
    const { el } = await setup();
    el.querySelector<HTMLButtonElement>('.ag-theme[data-mode="dark"]')!.click();
    expect(TestBed.inject(ThemeService).mode()).toBe('dark');
  });
});
