import { TestBed } from '@angular/core/testing';
import { CHAT_DEFAULTS_KEY, ChatDefaultsService } from './chat-defaults.service';

describe('ChatDefaultsService', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('starts at ask, in place, warm up on', () => {
    expect(TestBed.inject(ChatDefaultsService).value()).toEqual({ perm: 'ask', place: 'direct', warm: true });
  });

  it('keeps a change for the next launch', () => {
    const d = TestBed.inject(ChatDefaultsService);
    d.patch({ perm: 'read', warm: false });
    TestBed.tick();
    expect(JSON.parse(localStorage.getItem(CHAT_DEFAULTS_KEY)!)).toEqual({ perm: 'read', place: 'direct', warm: false });
  });

  it('ignores values it does not know', () => {
    localStorage.setItem(CHAT_DEFAULTS_KEY, JSON.stringify({ perm: 'yolo', place: 'cloud', warm: 'no' }));
    expect(TestBed.inject(ChatDefaultsService).value()).toEqual({ perm: 'ask', place: 'direct', warm: true });
  });
});
