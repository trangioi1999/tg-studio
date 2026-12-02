import { TestBed } from '@angular/core/testing';
import { AgentBackend } from '../../core/backend';
import { MockBackend } from '../../core/mock/mock-backend';
import { NetworkSettings } from './network-settings';

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('NetworkSettings', () => {
  let backend: MockBackend;
  beforeEach(() => {
    backend = new MockBackend();
    TestBed.configureTestingModule({ providers: [{ provide: AgentBackend, useValue: backend }] });
  });
  afterEach(() => TestBed.resetTestingModule());

  async function setup() {
    const fixture = TestBed.createComponent(NetworkSettings);
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }
  const press = (el: HTMLElement, text: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text)!.click();

  it('is off by default, with the address fields disabled', async () => {
    const { el } = await setup();
    expect(el.querySelector('[aria-pressed="true"]')?.textContent?.trim()).toBe('Không dùng');
    expect((el.querySelector('#nw-url') as HTMLInputElement).disabled).toBe(true);
  });

  it('saves a manual proxy with the password apart', async () => {
    const { fixture, el } = await setup();
    press(el, 'Thủ công');
    fixture.detectChanges();
    const type = (sel: string, value: string) => { const i = el.querySelector(sel) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); };
    type('#nw-url', 'http://proxy.example:3128');
    type('#nw-user', 'an');
    type('#nw-pass', 'p@ss');
    fixture.detectChanges();
    const save = vi.spyOn(backend, 'saveProxy');
    press(el, 'Lưu');
    await settle();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ mode: 'manual', url: 'http://proxy.example:3128', username: 'an' }), 'p@ss');
    expect(JSON.stringify(save.mock.calls[0][0])).not.toContain('p@ss');
  });

  it('shows the check result of each agent', async () => {
    const { fixture, el } = await setup();
    press(el, 'Thủ công');
    fixture.detectChanges();
    const i = el.querySelector('#nw-url') as HTMLInputElement; i.value = 'http://p:1'; i.dispatchEvent(new Event('input'));
    press(el, 'Lưu');
    await settle();
    press(el, 'Kiểm tra kết nối');
    await settle(); await settle();
    fixture.detectChanges();
    const text = el.querySelector('.nw-results')?.textContent ?? '';
    expect(text).toContain('182 ms');
    expect(text).toContain('407');
  });
});
