import { afterEach, describe, expect, it } from 'vitest';
import { setLang } from '../../i18n/translate';
import { appError, errorCode, errorText } from './errors';

describe('errorText', () => {
  afterEach(() => setLang('vi'));

  it('translates a core error by its code', () => {
    const e = { code: 'task.sessionClosed', params: {}, message: 'Phiên này đã đóng.' };
    expect(errorText(e)).toBe('Phiên này đã đóng.');
    setLang('en');
    expect(errorText(e)).toBe('This session has closed.');
  });

  it('fills the parameters of the code', () => {
    setLang('en');
    const e = appError('task.deletedCleanupFailed', 'Đã xoá cuộc trò chuyện, nhưng chưa dọn được bản nháp: x', { detail: 'x' });
    expect(errorText(e)).toBe('The conversation was deleted, but its drafts could not be cleaned up: x');
  });

  it('falls back to the core message for a code without a key', () => {
    setLang('en');
    expect(errorText(appError('workspace.noSuchThing', 'Thư mục không tồn tại: /x'))).toBe('Thư mục không tồn tại: /x');
  });

  it('shows the message of an unknown code, never a key', () => {
    setLang('en');
    expect(errorText(appError('unknown', 'Lỗi lạ'))).toBe('Lỗi lạ');
  });

  it('reads plain strings and Error objects', () => {
    expect(errorText('Lỗi chữ')).toBe('Lỗi chữ');
    expect(errorText(new Error('x'))).toBe('x');
    expect(errorText({ message: 'y' })).toBe('y');
  });

  it('adds the adapter log (and the claude.exe hint) after the translated text', () => {
    setLang('en');
    const e = appError('agents.probeTimeout', 'Claude không trả lời kịp.\n\nLog của adapter:\nboom', { agent: 'Claude', log: 'boom' });
    expect(errorText(e)).toBe('Claude did not answer in time.\n\nAdapter log:\nboom');
    expect(errorText({ ...e, params: { ...e.params, hint: 'claudeExe' } })).toContain('cannot find claude.exe');
    expect(errorText(appError('agents.probeTimeout', 'x', { agent: 'Claude' }))).toBe('Claude did not answer in time.');
  });

  it('never shows [object Object]', () => {
    for (const e of [{}, { code: 1 }, null, undefined, 3]) expect(errorText(e)).not.toContain('[object Object]');
  });
});

describe('errorCode', () => {
  it('is the core code, or null for anything else', () => {
    expect(errorCode(appError('task.sessionClosed', 'Phiên này đã đóng.'))).toBe('task.sessionClosed');
    expect(errorCode(new Error('task.sessionClosed'))).toBeNull();
    expect(errorCode('task.sessionClosed')).toBeNull();
    expect(errorCode(null)).toBeNull();
  });
});
