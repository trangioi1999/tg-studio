import { Run, labelsOf, turnStart } from '../../../services/runs/run';
import { Segment } from './timeline';

export type TurnStatus = 'running' | 'needs_you' | 'waiting' | 'failed' | 'stopped';

/** One word per state, the same in the chat header, the sidebar and the agent lanes. */
export const TURN_STATUS_LABEL = labelsOf<TurnStatus>({
  running: 'conversation.statusRunning', needs_you: 'conversation.statusNeedsYou', waiting: 'conversation.statusDone',
  failed: 'conversation.statusFailed', stopped: 'conversation.statusStopped',
});

/** How the run's current turn stands; an open session waits after every turn, but how that turn ended still shows. */
export function turnStatus(r: Run): TurnStatus {
  if (r.permissions.length) return 'needs_you';
  if (r.status === 'running') return 'running';
  if (r.status === 'failed' || r.lastTurn === 'failed') return 'failed';
  if (r.status === 'stopped' || r.status === 'interrupted' || r.lastTurn === 'stopped') return 'stopped';
  return 'waiting';
}

/** Tegi only shows up once the wait is noticeable (docs/06 §7). */
export const FIRST_TOKEN_DELAY = 1000;

/**
 * The agent is running, nothing of this turn has come back yet, and it has been a second.
 * App-side only: never stored, gone with the first segment of the answer.
 */
export function waitingFirstToken(r: Run, segments: readonly Segment[], now: number): boolean {
  if (r.status !== 'running' || r.permissions.length) return false;
  const last = segments.at(-1);
  if (last && last.kind !== 'user') return false;
  return now - turnStart(r) >= FIRST_TOKEN_DELAY;
}
