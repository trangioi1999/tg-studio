import { TestBed } from '@angular/core/testing';
import { ConfirmService, ConfirmSpec } from '../services/app/confirm.service';
import { ConfirmDialog } from './confirm-dialog';

const flush = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r)); };

function spec(run: () => Promise<void>): ConfirmSpec {
  return {
    icon: 'trash', title: 'Xoá “Sửa đăng nhập”?', desc: 'Xoá cuộc trò chuyện.', note: 'Tệp trong thư mục của bạn không bị đụng tới.', cta: 'Xoá cuộc trò chuyện',
    items: [{ name: 'Claude · 4 lượt', value: '$1.37' }, { name: 'Bản nháp', value: 'xoá', tone: 'gone' }], run,
  };
}

describe('ConfirmDialog (board ConfirmDelete)', () => {
  function setup() {
    const fixture = TestBed.createComponent(ConfirmDialog);
    const confirm = TestBed.inject(ConfirmService);
    const el = fixture.nativeElement as HTMLElement;
    document.body.appendChild(el);
    const render = () => { fixture.detectChanges(); return el; };
    return { confirm, el, render, fixture };
  }

  it('lists what goes, focuses Cancel, and Esc closes giving the focus back', async () => {
    const { confirm, el, render } = setup();
    const from = document.createElement('button');
    document.body.appendChild(from);
    confirm.ask(spec(() => Promise.resolve()), from);
    render();
    await flush();
    expect(el.querySelector('[role="alertdialog"]')).toBeTruthy();
    expect(el.querySelector('.cd-title')!.textContent).toBe('Xoá “Sửa đăng nhập”?');
    expect([...el.querySelectorAll('.cd-item')].map((i) => i.textContent)).toEqual(['Claude · 4 lượt$1.37', 'Bản nhápxoá']);
    expect(el.querySelector('[data-tone="gone"]')!.textContent).toBe('xoá');
    expect(document.activeElement!.textContent).toContain('Huỷ');
    el.querySelector('.cd')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    render();
    expect(confirm.current()).toBeNull();
    expect(document.activeElement).toBe(from);
    from.remove();
    el.remove();
  });

  it('runs the action, closes on success, and stays open with the error on failure', async () => {
    const { confirm, el, render } = setup();
    const run = vi.fn().mockRejectedValueOnce(new Error('git bận')).mockResolvedValueOnce(undefined);
    confirm.ask(spec(run));
    render();
    const danger = () => el.querySelector<HTMLButtonElement>('.btn.danger')!;
    danger().click();
    await flush();
    render();
    expect(confirm.current()).not.toBeNull();
    expect(el.querySelector('[role="alert"]')!.textContent).toContain('git bận');
    danger().click();
    await flush();
    render();
    expect(run).toHaveBeenCalledTimes(2);
    expect(confirm.current()).toBeNull();
    el.remove();
  });
});
