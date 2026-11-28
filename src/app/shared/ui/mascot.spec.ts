import { TestBed } from '@angular/core/testing';
import { Mascot } from './mascot';

describe('Mascot', () => {
  it('finishes a wave even when motion emits no animation events', () => {
    vi.useFakeTimers();
    try {
      const f = make('wave');
      let done = 0;
      f.componentInstance.waved.subscribe(() => done++);
      vi.advanceTimersByTime(1000);
      expect(done).toBe(1);
      f.nativeElement.querySelector('.mascot-strip').dispatchEvent(new Event('animationend'));
      expect(done).toBe(1);
      f.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  function make(pose: string, size = 90) {
    const f = TestBed.createComponent(Mascot);
    f.componentRef.setInput('pose', pose);
    f.componentRef.setInput('size', size);
    f.detectChanges();
    return f;
  }

  it('plays typing at 10 fps inside a square frame', () => {
    const el: HTMLElement = make('typing').nativeElement;
    const strip = el.querySelector<HTMLElement>('.mascot-strip')!;
    expect(strip.style.backgroundImage).toContain('mascot/sprite/typing.webp');
    expect(strip.style.animationDuration).toBe('0.8s');
    const box = el.querySelector<HTMLElement>('.mascot')!;
    expect(box.style.width).toBe('90px');
    expect(box.style.height).toBe('90px');
  });

  it.each([
    ['typing', 'Mèo TG đang gõ code'],
    ['running', 'Mèo TG đang chạy lệnh'],
    ['waiting', 'Mèo TG chờ bạn duyệt'],
    ['error', 'Mèo TG gặp lỗi'],
  ])('labels %s accessibly', (pose, label) => {
    expect(make(pose).nativeElement.querySelector('.mascot').getAttribute('aria-label')).toBe(label);
  });

  it.each(['animationiteration', 'animationend'])('finishes a wave only once on %s and can wave again', (event) => {
    const f = make('wave');
    let done = 0;
    f.componentInstance.waved.subscribe(() => done++);
    const strip = () => f.nativeElement.querySelector('.mascot-strip') as HTMLElement;
    expect(strip().style.backgroundImage).toContain('mascot/sprite/waiting.webp');
    strip().dispatchEvent(new Event(event));
    f.componentRef.setInput('size', 100);
    f.detectChanges();
    strip().dispatchEvent(new Event('animationend'));
    expect(done).toBe(1);
    f.componentRef.setInput('pose', 'idle');
    f.detectChanges();
    strip().dispatchEvent(new Event(event));
    expect(done).toBe(1);
    f.componentRef.setInput('pose', 'wave');
    f.detectChanges();
    strip().dispatchEvent(new Event(event));
    expect(done).toBe(2);
  });

  it('marks only the lead cat for light motion and keeps the sprite in off mode', () => {
    document.documentElement.dataset['motion'] = 'off';
    try {
      const f = make('sleep');
      const box = f.nativeElement.querySelector('.mascot') as HTMLElement;
      expect(box.hasAttribute('data-lead')).toBe(false);
      expect(box.querySelector('.mascot-strip')).not.toBeNull();
      expect(box.hasAttribute('hidden')).toBe(false);
      f.componentRef.setInput('lead', true);
      f.detectChanges();
      expect(box.hasAttribute('data-lead')).toBe(true);
      expect(box.querySelector('.mascot-z')).toBeNull();
    } finally {
      delete document.documentElement.dataset['motion'];
    }
  });
});
