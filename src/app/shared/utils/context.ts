import { AgentCommand, AgentId, ContextCategory, ContextUsage } from '../../core/protocol';
import { fmtTokens as fmt } from './format';
import { I18nKey, t } from '../../i18n/translate';

const fmtTokens = (n: number) => fmt(n).replace(/\.0(?=[kM]$)/, '');

/** Colour of the context chip: calm below half, warning up to 80 %, red above. */
export function contextTone(percent: number | null): 'run' | 'wait' | 'fail' | null {
  if (percent === null) return null;
  return percent > 80 ? 'fail' : percent >= 50 ? 'wait' : 'run';
}

/** "18% · 184k/1M" with both numbers, "7%" with only a percentage, "184k token" with only a count. */
export function contextLabel(c: ContextUsage): string {
  const used = c.used !== null ? fmtTokens(c.used) : null;
  const pct = c.percent !== null ? `${Math.round(c.percent)}%` : null;
  if (used && c.size !== null && pct) return `${pct} · ${used}/${fmtTokens(c.size)}`;
  return pct ?? (used ? `${used} token` : '');
}

/** Whether the agent can summarise its own conversation: Claude always, the others if they list `compact`. */
export function canCompact(agent: AgentId, commands: AgentCommand[]): boolean {
  return agent === 'claude' || commands.some((c) => c.name === 'compact');
}

const NAMES: Record<string, I18nKey> = {
  messages: 'shell.ctxMessages', mcp_tools: 'shell.ctxMcpTools', system_tools: 'shell.ctxSystemTools', memory_files: 'shell.ctxMemoryFiles', skills: 'shell.ctxSkills',
  system_prompt: 'shell.ctxSystemPrompt', mcp_instructions: 'shell.ctxMcpInstructions', custom_agents: 'shell.ctxCustomAgents',
  autocompact_buffer: 'shell.ctxAutocompact', free_space: 'shell.ctxFree',
};

export function categoryName(c: ContextCategory): string {
  const key = c.id && Object.hasOwn(NAMES, c.id) ? NAMES[c.id] : null;
  return key ? t(key) : c.name;
}

/** Bar colours for the used categories, in order; the buffer and free space have their own. */
export const CATEGORY_COLORS = ['#6e9bf5', '#ff8a3d', '#3fbfa0', '#e8b672', '#b48cf0', '#9a9aa5', '#7c7c87', '#d98bb4'];
