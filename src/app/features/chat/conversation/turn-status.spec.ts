import { Run } from '../../../services/runs/run';
import { FIRST_TOKEN_DELAY, waitingFirstToken } from './turn-status';
import { Segment } from './timeline';

const run = (over: Partial<Run> = {}) => ({ status: 'running', permissions: [], lines: [], startedAt: 1000, endedAt: null, ...over }) as Run;
const text = { kind: 'text', text: 'Hi' } as Segment;
const user = { kind: 'user', text: 'Next' } as Segment;

describe('waitingFirstToken', () => {
  it('waits a second before Tegi shows', () => {
    expect(waitingFirstToken(run(), [], 1000 + FIRST_TOKEN_DELAY - 1)).toBe(false);
    expect(waitingFirstToken(run(), [], 1000 + FIRST_TOKEN_DELAY)).toBe(true);
  });

  it('leaves as soon as the answer starts', () => {
    expect(waitingFirstToken(run(), [text], 9000)).toBe(false);
  });

  it('waits again after a follow-up message', () => {
    expect(waitingFirstToken(run({ turnAt: 5000 }), [text, user], 5000 + FIRST_TOKEN_DELAY)).toBe(true);
  });

  it('stays away while an approval card is up or the run is idle', () => {
    expect(waitingFirstToken(run({ permissions: [{}] as Run['permissions'] }), [], 9000)).toBe(false);
    expect(waitingFirstToken(run({ status: 'idle' }), [], 9000)).toBe(false);
  });
});
