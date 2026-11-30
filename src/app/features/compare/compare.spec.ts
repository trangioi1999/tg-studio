import { setLang } from '../../i18n/translate';
import { Run } from '../../services/runs/run';
import { suggestMessage } from './compare';

const run = (over: Partial<Run>): Run => ({
  id: 'r', agent: 'claude', prompt: 'Thêm export CSV', cwd: '/a', startedAt: 1, endedAt: null, status: 'done', lines: [], usage: null, exitCode: null, restored: false,
  task: true, permissions: [], lastMessage: '', group: null, thread: 't', project: '/a', scope: null, waits: [], plan: [], progress: null, ...over,
});

describe('suggestMessage', () => {
  afterEach(() => setLang('vi'));

  it('does not follow the UI language', () => {
    const r = run({ lastMessage: '\nĐã thêm nút xuất CSV\nchi tiết' });
    const vi = suggestMessage(r);
    setLang('en');
    expect(suggestMessage(r)).toBe(vi);
    expect(vi).toBe('Đã thêm nút xuất CSV');
    expect(suggestMessage(run({}))).toBe('Thêm export CSV');
  });
});
