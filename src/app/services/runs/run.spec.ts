import { Run, RUN_STATUS_LABEL, canSwitchLive, lineText, recapOf } from './run';
import { msgLine } from '../../features/chat/conversation/describe-line';
import { TURN_STATUS_LABEL } from '../../features/chat/conversation/turn-status';
import { setLang } from '../../i18n/translate';

const run = (over: Partial<Run>): Run => ({ id: 'r', agent: 'claude', prompt: '', cwd: '/d', startedAt: 0, endedAt: null, status: 'idle', lines: [], usage: null, exitCode: null, restored: false, task: true, permissions: [], perm: 'read', ...over }) as Run;

describe('canSwitchLive', () => {
  it('lets Claude change between every mode in the open session', () => {
    expect(canSwitchLive(run({}), 'ask')).toBe(true);
    expect(canSwitchLive(run({ perm: 'auto' }), 'deny')).toBe(true);
  });
  it('keeps Chỉ hỏi apart for the other agents', () => {
    expect(canSwitchLive(run({ agent: 'codex' }), 'ask')).toBe(false);
    expect(canSwitchLive(run({ agent: 'gemini', perm: 'ask' }), 'deny')).toBe(false);
    expect(canSwitchLive(run({ agent: 'codex', perm: 'ask' }), 'auto')).toBe(true);
  });
  it('needs a live session', () => {
    expect(canSwitchLive(run({ restored: true }), 'ask')).toBe(false);
    expect(canSwitchLive(run({ status: 'done' }), 'ask')).toBe(false);
  });
});

describe('run i18n', () => {
  afterEach(() => setLang('vi'));

  it('recapOf stays Vietnamese whatever the UI language', () => {
    const input = { prompt: 'câu đầu', lines: [{ text: 'trả lời', tone: 'text' as const }] };
    const vi = recapOf(input);
    setLang('en');
    expect(recapOf(input)).toBe(vi);
    expect(vi).toContain('Tóm tắt cuộc trò chuyện trước');
  });

  it('status labels follow the language', () => {
    expect(RUN_STATUS_LABEL.running).toBe('đang chạy');
    expect(TURN_STATUS_LABEL.needs_you).toBe('Chờ duyệt');
    setLang('en');
    expect(RUN_STATUS_LABEL.running).toBe('running');
    expect(TURN_STATUS_LABEL.needs_you).toBe('Needs you');
  });

  it('lineText draws an app line in the current language, other lines as they came', () => {
    const note = msgLine({ key: 'conversation.checkPassed', params: { command: 'npm test', secs: 2 } });
    expect(note.text).toBe('Kiểm tra `npm test`: đạt (2 s)');
    setLang('en');
    expect(note.text).toBe('Kiểm tra `npm test`: đạt (2 s)');
    expect(lineText(note)).toBe('Check `npm test`: passed (2 s)');
    expect(lineText({ text: 'raw' })).toBe('raw');
  });
});
