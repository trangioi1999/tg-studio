import { DetectedAgent } from '../../../core/protocol';
import { setLang } from '../../../i18n/translate';
import { homeCards } from './chat-home';

const agent = (id: DetectedAgent['id'], over: Partial<DetectedAgent> = {}): DetectedAgent => ({
  id, name: id, binary: id, path: `/bin/${id}`, version: '1', headless: true, auth: 'ok', ...over,
});

describe('Start screen agent cards', () => {
  beforeEach(() => setLang('en'));
  afterEach(() => setLang('vi'));

  it('says the model and how much of the plan is used, credits for Kiro, and what is missing', () => {
    const now = 1_000;
    const cards = homeCards(
      [agent('claude'), agent('codex', { auth: 'none' }), agent('gemini', { path: null }), agent('kiro')],
      {
        claude: { agent: 'claude', at: now, windows: [{ id: 'five_hour', utilization: 0.62, resetsAt: null, status: null }] },
        kiro: { agent: 'kiro', at: now, windows: [{ id: 'monthly', utilization: 0.167, resetsAt: null, status: null, used: 334.17, limit: 2000 }] },
      },
      now,
      (a) => (a === 'claude' ? 'Opus' : null),
      'claude',
    );
    expect(cards.map((c) => [c.name, c.sub, c.tone, c.on, c.usable])).toEqual([
      ['Claude', 'Opus · 62% of 5h', 'warn', true, true],
      ['Codex', 'Needs sign-in', 'warn', false, true],
      ['Gemini', 'not installed', 'off', false, false],
      ['Kiro', '334 / 2,000 credits', 'ok', false, true],
    ]);
  });
});
