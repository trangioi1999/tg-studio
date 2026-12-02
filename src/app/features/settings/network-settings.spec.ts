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

  const pick = (el: HTMLElement, text: string) => [...el.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((b) => b.textContent?.includes(text))!.click();
  const type = (el: HTMLElement, sel: string, value: string) => { const i = el.querySelector(sel) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event('input')); };

  it('says where the system proxy comes from on each platform', async () => {
    const { fixture, el } = await setup();
    const lead = () => [...el.querySelectorAll('[role="radio"]')].find((b) => b.textContent?.includes('Theo hệ thống'))!.querySelector('small')!.textContent;
    (fixture.componentInstance as unknown as { isMac: { set(v: boolean): void } }).isMac.set(true);
    fixture.detectChanges();
    expect(lead()).toBe('Đọc proxy trong Cài đặt Mạng của macOS');
    (fixture.componentInstance as unknown as { isMac: { set(v: boolean): void } }).isMac.set(false);
    fixture.detectChanges();
    expect(lead()).toContain('HTTPS_PROXY');
  });

  it('is off by default, with no address fields and nothing to save', async () => {
    const { el } = await setup();
    expect(el.querySelector('[role="radio"][aria-checked="true"]')?.textContent).toContain('Không dùng');
    expect(el.querySelector('#nw-url')).toBeNull();
    expect(el.querySelector('.nw-unsaved')).toBeNull();
  });

  it('shows the form only for a manual proxy, and flags an address without a scheme', async () => {
    const { fixture, el } = await setup();
    pick(el, 'Thủ công');
    fixture.detectChanges();
    type(el, '#nw-url', 'proxy.example:3128');
    fixture.detectChanges();
    expect(el.querySelector('#nw-url')?.classList).toContain('bad');
    expect(el.querySelector('.nw-unsaved')?.textContent).toContain('Có thay đổi chưa lưu');
    const save = [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Lưu và kiểm tra')!;
    expect(save.disabled).toBe(true);
    press(el, 'Bỏ thay đổi');
    fixture.detectChanges();
    expect(el.querySelector('#nw-url')).toBeNull();
    expect(el.querySelector('.nw-unsaved')).toBeNull();
  });

  it('saves a manual proxy with the password apart', async () => {
    const { fixture, el } = await setup();
    pick(el, 'Thủ công');
    fixture.detectChanges();
    type(el, '#nw-url', 'http://proxy.example:3128');
    type(el, '#nw-user', 'an');
    type(el, '#nw-pass', 'p@ss');
    fixture.detectChanges();
    const save = vi.spyOn(backend, 'saveProxy');
    press(el, 'Lưu và kiểm tra');
    await settle();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ mode: 'manual', url: 'http://proxy.example:3128', username: 'an' }), 'p@ss');
    expect(JSON.stringify(save.mock.calls[0][0])).not.toContain('p@ss');
  });

  it('checks each agent right after saving, with a fix for a 407', async () => {
    const { fixture, el } = await setup();
    pick(el, 'Thủ công');
    fixture.detectChanges();
    type(el, '#nw-url', 'http://p:1');
    fixture.detectChanges();
    press(el, 'Lưu và kiểm tra');
    await settle(); await settle(); await settle();
    fixture.detectChanges();
    const text = el.querySelector('.nw-results')?.textContent ?? '';
    expect(text).toContain('182 ms');
    expect(text).toContain('407');
    expect([...el.querySelectorAll('.nw-results button')].map((b) => b.textContent?.trim())).toContain('Sửa đăng nhập');
  });
});
