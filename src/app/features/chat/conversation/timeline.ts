import { MiniDiff, ToolHead } from './tool-step';
import { ConsoleLine, lineText } from './describe-line';

export type StepState = 'done' | 'running' | 'failed' | 'note';

export interface WorkStep {
  /** Verb-first action as the agent named it, e.g. "Read src/app.ts". */
  text: string;
  state: StepState;
  head?: ToolHead;
  result?: string;
  diff?: MiniDiff;
}

/** What a run said, in the order the chat shows it. Raw events never get here. */
export type Segment =
  | { kind: 'user'; text: string }
  | { kind: 'text'; text: string }
  | { kind: 'work'; steps: WorkStep[]; failed: number; live: boolean }
  /** Delegations made here: an id for a live one, else the saved one's order in the run. */
  | { kind: 'delegate'; refs: (string | number)[] };

/**
 * Groups a run's console lines for the chat: messages stay as they are, tool calls
 * between them collapse into one work log, and protocol noise (system events, the CLI
 * path, "✓ success", plans, unknown JSON) is dropped. `running` marks the last step
 * of a trailing work log as the one in progress.
 */
export function segmentsOf(lines: ConsoleLine[], running: boolean): Segment[] {
  const out: Segment[] = [];
  const work = (): Extract<Segment, { kind: 'work' }> => {
    const last = out.at(-1);
    if (last?.kind === 'work') return last;
    const fresh = { kind: 'work' as const, steps: [] as WorkStep[], failed: 0, live: false };
    out.push(fresh);
    return fresh;
  };
  let saved = 0;
  for (const line of lines) {
    switch (line.tone) {
      case 'delegate': {
        const ref = line.label ?? saved++;
        const last = out.at(-1);
        if (last?.kind === 'delegate') last.refs.push(ref);
        else out.push({ kind: 'delegate', refs: [ref] });
        break;
      }
      case 'user':
        out.push({ kind: 'user', text: line.text });
        break;
      case 'text': {
        const text = line.text.trim();
        if (text) out.push({ kind: 'text', text });
        break;
      }
      case 'tool':
      case 'error': {
        if (line.tone === 'error' && !line.head) {
          work().steps.push({ text: lineText(line).trim(), state: 'note' });
          break;
        }
        const failed = /\s✕$/.test(line.text);
        // The agent's description ("Run the tests") reads better than a long command line.
        const text = line.head?.desc ?? line.text.replace(/^›\s*/, '').replace(/\s[✓✕]$/, '').trim();
        if (!text) break;
        const group = work();
        group.steps.push({ text, state: failed ? 'failed' : 'done', ...(line.head ? { head: line.head } : {}), ...(line.result ? { result: line.result } : {}), ...(line.diff ? { diff: line.diff } : {}) });
        if (failed) group.failed++;
        break;
      }
      default:
        // muted / ok: protocol noise, not conversation.
        break;
    }
  }
  const last = out.at(-1);
  if (running && last?.kind === 'work') {
    last.live = true;
    const step = last.steps.at(-1);
    if (step?.state === 'done') step.state = 'running';
  }
  return out;
}
