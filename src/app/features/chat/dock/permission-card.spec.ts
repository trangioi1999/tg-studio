import { TestBed } from '@angular/core/testing';
import { PermissionRequest } from '../../../core/protocol';
import { RunsService } from '../../../services/runs/runs.service';
import { PermissionCard } from './permission-card';

describe('PermissionCard', () => {
  function render(toolCall: PermissionRequest['toolCall']): HTMLElement {
    TestBed.configureTestingModule({ providers: [{ provide: RunsService, useValue: { respondPermission: vi.fn() } }] });
    const fixture = TestBed.createComponent(PermissionCard);
    fixture.componentRef.setInput('runId', 'r');
    fixture.componentRef.setInput('agent', 'claude');
    fixture.componentRef.setInput('request', { requestId: 'p', toolCall, options: [], rule: null });
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('chỉ hiện dạng code khi tiêu đề trùng lệnh', () => {
    const el = render({ title: ' npm test ', rawInput: { command: 'npm test' } });
    expect(el.querySelector('code')?.textContent).toBe('npm test');
    expect(el.querySelector('.permission-meta')).toBeNull();
  });

  it('hiện cả tiêu đề và lệnh khi khác nhau', () => {
    const el = render({ title: 'Chạy test', rawInput: { command: ['npm', 'test'] } });
    expect(el.querySelector('.permission-meta')?.textContent).toBe('Chạy test');
    expect(el.querySelector('code')?.textContent).toBe('npm test');
  });

  it('says what the agent wants, like the Chat board', () => {
    expect(render({ title: 'x', rawInput: { command: 'npm test' } }).querySelector('.permission-head')?.textContent).toContain('Claude muốn chạy một lệnh');
    TestBed.resetTestingModule();
    expect(render({ title: 'a.ts', kind: 'edit' }).querySelector('.permission-head')?.textContent).toContain('Claude muốn sửa một tệp');
  });

  it('puts Allow once first and dark, then Always allow, then Deny', () => {
    TestBed.configureTestingModule({ providers: [{ provide: RunsService, useValue: { respondPermission: vi.fn() } }] });
    const fixture = TestBed.createComponent(PermissionCard);
    fixture.componentRef.setInput('runId', 'r');
    fixture.componentRef.setInput('agent', 'claude');
    fixture.componentRef.setInput('request', {
      requestId: 'p', toolCall: { rawInput: { command: 'npm test' } }, rule: 'npm test',
      options: [{ optionId: 'a', name: 'Allow', kind: 'allow_once' }, { optionId: 'r', name: 'Reject', kind: 'reject_once' }],
    });
    fixture.detectChanges();
    const buttons = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.permission-actions button'));
    expect(buttons.map((b) => b.className)).toEqual(['btn permission-allow', 'btn', 'btn deny']);
    expect(buttons[1].textContent).toContain('npm test');
  });
});
