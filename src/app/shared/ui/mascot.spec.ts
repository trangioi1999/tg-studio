import { TestBed } from '@angular/core/testing';
import { BODY_MIN, Mascot, MascotPose, TEGI } from './mascot';

describe('Mascot', () => {
  function make(pose: string, size = 120) {
    const f = TestBed.createComponent(Mascot);
    f.componentRef.setInput('pose', pose);
    f.componentRef.setInput('size', size);
    f.detectChanges();
    return f;
  }
  const img = (f: ReturnType<typeof make>) => f.nativeElement.querySelector('.mascot-img') as HTMLImageElement;
  const box = (f: ReturnType<typeof make>) => f.nativeElement.querySelector('.mascot') as HTMLElement;

  it.each([
    ['idle', 'hero'], ['thinking', 'think'], ['typing', 'think'], ['running', 'think'], ['waiting', 'hero'],
    ['success', 'cheer'], ['love', 'love'], ['error', 'oops'], ['sleep', 'sleep'], ['wave', 'wave'],
  ] as [MascotPose, string][])('shows a face that matches %s', (pose, file) => {
    expect(TEGI[pose]).toBe(file);
    const f = make(pose);
    expect(img(f).getAttribute('src')).toBe(`mascot/tegi/${file}.webp`);
    expect(box(f).dataset['form']).toBe('body');
  });

  it('uses the round head below the body size and keeps the pose for the ring', () => {
    const f = make('error', BODY_MIN - 1);
    expect(img(f).getAttribute('src')).toBe('mascot/tegi/head.webp');
    expect(box(f).dataset['form']).toBe('head');
    expect(box(f).dataset['pose']).toBe('error');
    expect(box(f).style.width).toBe(`${BODY_MIN - 1}px`);
  });

  it.each([
    ['typing', 'Tegi đang xem agent viết code'],
    ['waiting', 'Tegi chờ bạn duyệt'],
    ['error', 'Tegi thấy có lỗi'],
  ])('labels %s accessibly', (pose, label) => {
    expect(box(make(pose)).getAttribute('aria-label')).toBe(label);
  });

  it('finishes a wave even when motion emits no animation events', () => {
    vi.useFakeTimers();
    try {
      const f = make('wave');
      let done = 0;
      f.componentInstance.waved.subscribe(() => done++);
      vi.advanceTimersByTime(1000);
      expect(done).toBe(1);
      img(f).dispatchEvent(new Event('animationend'));
      expect(done).toBe(1);
      f.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['animationiteration', 'animationend'])('finishes a wave only once on %s and can wave again', (event) => {
    const f = make('wave');
    let done = 0;
    f.componentInstance.waved.subscribe(() => done++);
    img(f).dispatchEvent(new Event(event));
    img(f).dispatchEvent(new Event('animationend'));
    expect(done).toBe(1);
    f.componentRef.setInput('pose', 'idle');
    f.detectChanges();
    img(f).dispatchEvent(new Event(event));
    expect(done).toBe(1);
    f.componentRef.setInput('pose', 'wave');
    f.detectChanges();
    img(f).dispatchEvent(new Event(event));
    expect(done).toBe(2);
  });

  it('marks only the lead Tegi', () => {
    const f = make('sleep');
    expect(box(f).hasAttribute('data-lead')).toBe(false);
    f.componentRef.setInput('lead', true);
    f.detectChanges();
    expect(box(f).hasAttribute('data-lead')).toBe(true);
  });
});
