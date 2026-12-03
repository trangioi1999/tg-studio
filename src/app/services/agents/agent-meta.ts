import { AgentId } from '../../core/protocol';
import { t } from '../../i18n/translate';

/** How the app shows each agent: names, install and login hints, colors. Not part of the wire contract. */
export interface AgentMeta {
  name: string;
  color: string;
  /**
   * Chart colour validated with the dataviz palette check (band, chroma, CVD ΔE ≥ 8,
   * contrast on both themes). docs/06-design-system.md §2.4. Charts only.
   */
  chart: string;
  install: string;
  /** Run in a terminal to log in. */
  login: string;
}

export const AGENT_META: Record<AgentId, AgentMeta> = {
  claude: { name: 'Claude Code', color: '#D97757', chart: '#D97757', install: 'npm i -g @anthropic-ai/claude-code', login: 'claude auth login' },
  codex: { name: 'Codex', color: '#1F9E89', chart: '#1F9E89', install: 'npm i -g @openai/codex', login: 'codex login' },
  gemini: { name: 'Gemini CLI', color: '#4B7BEC', chart: '#4B7BEC', install: 'npm i -g @google/gemini-cli', login: 'gemini' },
  // Kiro has no one-line install: the hint is text, so it follows the language.
  kiro: { name: 'Kiro CLI', color: '#B75CC2', chart: '#B75CC2', get install() { return t('shell.kiroInstall'); }, login: 'kiro-cli login' },
};

export const AGENT_IDS: AgentId[] = ['claude', 'codex', 'gemini', 'kiro'];
