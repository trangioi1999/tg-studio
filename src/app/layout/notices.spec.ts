import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BudgetService } from '../services/usage/budget.service';
import { AgentBackend } from '../core/backend';
import { MockBackend } from '../core/mock/mock-backend';
import { Notices } from './notices';
import { TitleBar } from './title-bar';

describe('Notices', () => {
  afterEach(() => TestBed.resetTestingModule());
  it('shows budget notices without a status bar, and dismisses one', () => {
    const dismiss = vi.fn();
    TestBed.configureTestingModule({ providers: [{ provide: BudgetService, useValue: { notices: signal(['Đã vượt ngân sách ngày']), dismiss } }] });
    const fixture = TestBed.createComponent(Notices); fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.notice')?.textContent).toContain('Đã vượt ngân sách ngày');
    root.querySelector<HTMLButtonElement>('[aria-label="Đóng thông báo"]')!.click();
    expect(dismiss).toHaveBeenCalledWith(0);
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
