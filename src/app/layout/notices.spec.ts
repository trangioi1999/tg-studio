import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BudgetService } from '../services/usage/budget.service';
import { AgentBackend } from '../core/backend';
import { MockBackend } from '../core/mock/mock-backend';
import { Notices } from './notices';
import { TitleBar } from './title-bar';
import { NoticesService } from '../services/app/notices.service';
import { UiService } from '../services/app/ui.service';

describe('Notices', () => {
  afterEach(() => TestBed.resetTestingModule());
  it('shows budget stops as sticky toasts with a link to the budget, and dismisses one', () => {
    const dismiss = vi.fn();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new MockBackend() }, { provide: BudgetService, useValue: { notices: signal(['Đã vượt ngân sách ngày']), dismiss } }] });
    const fixture = TestBed.createComponent(Notices); fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.nt[data-tone="fail"]')?.textContent).toContain('Đã vượt ngân sách ngày');
    root.querySelector<HTMLButtonElement>('[aria-label="Đóng thông báo"]')!.click();
    expect(dismiss).toHaveBeenCalledWith(0);
    root.querySelector<HTMLButtonElement>('.nt-act')!.click();
    expect(TestBed.inject(UiService).screen()).toBe('settings');
    expect(TestBed.inject(UiService).settingsTab()).toBe('budget');
  });
  it('renders a toast with the agent logo and its action, which closes it', () => {
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new MockBackend() }] });
    const fixture = TestBed.createComponent(Notices);
    const notices = TestBed.inject(NoticesService);
    const run = vi.fn();
    notices.push({ tone: 'done', agent: 'claude', title: 'Claude đã xong', sub: 'Sửa lỗi đăng nhập', action: { label: 'Xem lại', run }, sticky: true });
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const toast = root.querySelector('.nt[data-tone="done"]')!;
    expect(toast.querySelector('img.nt-logo')?.getAttribute('src')).toBe('agents/claude.svg');
    expect(toast.querySelector('.nt-text b')?.textContent).toBe('Claude đã xong');
    expect(toast.querySelector('.nt-text span')?.textContent).toBe('Sửa lỗi đăng nhập');
    toast.querySelector<HTMLButtonElement>('.nt-act')!.click();
    fixture.detectChanges();
    expect(run).toHaveBeenCalled();
    expect(root.querySelector('.nt')).toBeNull();
  });
  it('the title bar marks the mock backend with a chip', () => {
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: new MockBackend() }] });
    const fixture = TestBed.createComponent(TitleBar); fixture.detectChanges();
    const chip = (fixture.nativeElement as HTMLElement).querySelector('.tb-chip');
    expect(chip?.textContent?.trim()).toBe('Giả lập');
    expect(chip?.getAttribute('title')).toContain('npm run dev');
    expect(document.querySelector('.statusbar')).toBeNull();
  });
});
