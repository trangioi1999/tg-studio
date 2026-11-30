import { Run, labelsOf } from '../../../services/runs/run';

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
