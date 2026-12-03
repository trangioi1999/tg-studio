import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { BudgetService } from '../../services/usage/budget.service';
import { PRICE_HISTORY } from '../../services/usage/pricing';
import { PriceSettings } from './price-settings';

const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); };

describe('PriceSettings', () => {
  let backend: MockBackend;
  beforeEach(() => {
    backend = new MockBackend();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
  });
  afterEach(() => { TestBed.resetTestingModule(); PRICE_HISTORY.set([]); });

  async function setup() {
    const fixture = TestBed.createComponent(PriceSettings);
    await TestBed.inject(BudgetService).load();
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('shows three budget cards and one price row per model', async () => {
    const { el } = await setup();
    expect([...el.querySelectorAll('.bu-card .st-lbl')].map((l) => l.textContent?.trim())).toEqual(['Hằng ngày', 'Hằng tháng', 'Mỗi lượt chạy']);
    const models = [...el.querySelectorAll('.bu-price .bu-model')].map((m) => m.textContent?.trim());
    expect(models).toEqual(['claude-haiku-4-5', 'claude-opus-4-5', 'claude-sonnet-4-5', 'gpt-5-codex', 'gemini-2.5-pro']);
    expect(el.querySelector('.bu-price')?.textContent).toContain('$1.25');
  });

  it('adds a model price from the start of today and saves a monthly cap', async () => {
    const { fixture, el } = await setup();
    const add = vi.spyOn(backend, 'addPrice');
    [...el.querySelectorAll<HTMLButtonElement>('.bu-head .btn')][0].click();
    fixture.detectChanges();
    const inputs = [...el.querySelectorAll<HTMLInputElement>('.bu-form input')];
    const type = (i: HTMLInputElement, v: string) => { i.value = v; i.dispatchEvent(new Event('input')); };
    type(inputs[0], 'claude-opus-5-5');
    type(inputs[1], '5');
    type(inputs[2], '25');
    fixture.detectChanges();
    (el.querySelector('.bu-form .btn.primary') as HTMLButtonElement).click();
    await settle();
    const today = new Date(); today.setHours(0, 0, 0, 0);
    expect(add).toHaveBeenCalledWith(expect.objectContaining({ agent: 'claude', model: 'claude-opus-5-5', input: 5, output: 25, cachedInput: null, fromMs: today.getTime() }));

    const caps = [...el.querySelectorAll<HTMLButtonElement>('.bu-cap')];
    caps[1].click();
    fixture.detectChanges();
    const cap = el.querySelector<HTMLInputElement>('.bu-cap-edit input')!;
    cap.value = '150';
    cap.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    expect(TestBed.inject(BudgetService).budgets().monthly).toBe(150);
  });
});
